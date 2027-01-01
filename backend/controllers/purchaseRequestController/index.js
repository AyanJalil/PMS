const mongoose = require("mongoose");
const PurchaseRequest = require("../../models/PurchaseRequest");
const Medicine = require("../../models/Medicine");
const Sale = require("../../models/Sale");
const User = require("../../models/User");
const { DOSAGE_FORMS, PURCHASE_REQUEST_STATUS, USER_ROLE } = require("../../constants");
const { conflict, forbidden, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { nextSeq, pad } = require("../../helpers/counters");
const { dayRange, isExpired } = require("../../helpers/dates");
const { monthRange, previousMonth } = require("../../helpers/doctorRecord");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { addToBatch, userRef } = require("../../helpers/stock");
const { nonNegative, objectId, positiveInt, required, searchRegex, str, validDate } = require("../../helpers/validate");
const { runTxn } = require("../../helpers/txn");
const { readPack, round4, unitSize } = require("../../helpers/pack");
const { learnPrices } = require("../../helpers/vendorChoice");

// Units in one of a line's quantity: its box size when ordered by the box.
const sizeOf = (l) => (l.packSize >= 2 ? l.packSize : 1);
// { packSize } for a line ordered by the box (unit "box"), else nothing.
const packOf = (unit, medicine, label) => {
  const n = unitSize(unit, medicine, label);
  return n > 1 ? { packSize: n } : {};
};

const { CURRENT } = PurchaseRequest;

// Which status can follow which, for each kind of request.
const NEXT = {
  staff: {
    pending: ["ordered", "cancelled"],
    ordered: ["accepted", "cancelled"],
    accepted: ["dispatched", "cancelled"],
    dispatched: ["received", "cancelled"],
    received: [],
    cancelled: [],
  },
  doctor: {
    pending: ["approved", "cancelled"],
    approved: ["received", "cancelled"],
    received: [],
    cancelled: [],
  },
};
// The vendor's two steps on an order sent to them.
const VENDOR_MOVES = { ordered: "accepted", accepted: "dispatched" };
const OPEN = ["pending", "approved", "ordered", "accepted", "dispatched"];

// A request a doctor made in their own name, or a vendor order made by the
// admin. Older documents have no source: a doctor's own has createdBy = doctor.
const sourceOf = (pr) =>
  pr.source ?? (pr.createdBy?._id && pr.createdBy._id.toString() === pr.doctor?._id?.toString() ? "doctor" : "staff");
const SOURCE_QUERY = {
  doctor: { $or: [{ source: "doctor" }, { source: { $exists: false }, $expr: { $eq: ["$createdBy._id", "$doctor._id"] } }] },
  staff: { $or: [{ source: "staff" }, { source: { $exists: false }, $expr: { $ne: ["$createdBy._id", "$doctor._id"] } }] },
};

const forStaff = (pr) => ({ ...pr, source: sourceOf(pr) });
// Doctors see what is being bought, not what the pharmacy pays for it.
const forDoctor = ({ bill, orderBill, payment, priceUpdates, plannedVendor, ...pr }) => ({ ...pr, source: sourceOf(pr) });
// What a vendor sees: the order itself, not whose prescriptions it came from.
const forVendor = (pr, lastPrices) => ({
  _id: pr._id,
  requestNo: pr.requestNo,
  status: pr.status,
  vendor: pr.vendor,
  note: pr.note,
  // lastPrice: the old bill's price, the starting point for the vendor's bill
  // (per box on a line ordered by the box). Orders sent before there was an
  // old bill use what the pharmacy pays now.
  items: pr.items.map(({ soldQty, ...l }) => {
    const sent = pr.orderBill?.items.find((x) => x.medicineId.toString() === l.medicineId.toString());
    if (sent) return { ...l, lastPrice: sent.unitPrice ?? 0 };
    return lastPrices ? { ...l, lastPrice: round2((lastPrices.get(l.medicineId.toString()) ?? 0) * sizeOf(l)) } : l;
  }),
  orderBill: pr.orderBill ?? null,
  history: pr.history.filter((h) => h.status !== "pending"),
  orderedAt: pr.history.find((h) => h.status === "ordered")?.at ?? null,
  bill: pr.bill ?? null,
  payment: pr.payment ?? null,
  createdAt: pr.createdAt,
  updatedAt: pr.updatedAt,
});
const isVendor = (req) => req.user.role === USER_ROLE.VENDOR;
const isDoctorUser = (req) => req.user.role === USER_ROLE.DOCTOR;
const show = (req, pr) => (isVendor(req) ? forVendor(pr) : isDoctorUser(req) ? forDoctor(pr) : forStaff(pr));
const round2 = (n) => Math.round(n * 100) / 100;
// The box price a new medicine starts with, for its price history.
const added0 = (line, p) => (line.newPackSize && p.packPrice != null ? p.packPrice : undefined);

/**
 * The old bill, written when an order is sent to a vendor: every line at the
 * inventory's purchase cost (per box on a line ordered by the box). A new
 * medicine has no cost yet: its price is null and it is left out of the total.
 */
async function orderBillOf(items, by) {
  const ids = items.filter((l) => !l.newMedicine).map((l) => l.medicineId);
  const meds = await Medicine.find({ _id: { $in: ids } }, { purchaseCost: 1 }).lean();
  const cost = new Map(meds.map((m) => [m._id.toString(), m.purchaseCost]));
  const lines = items.map((l) => {
    const c = l.newMedicine ? undefined : cost.get(l.medicineId.toString());
    const unitPrice = c == null ? null : round2(c * sizeOf(l));
    return {
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      quantity: l.quantity,
      ...(sizeOf(l) > 1 ? { packSize: l.packSize } : {}),
      unitPrice,
      amount: unitPrice == null ? null : round2(unitPrice * l.quantity),
    };
  });
  return { items: lines, total: round2(lines.reduce((s, x) => s + (x.amount ?? 0), 0)), at: new Date(), by };
}

// bill: [{ medicineId, unitPrice }], one for every line of the order; a line
// the vendor cannot supply: { medicineId, rejected: true, reason? }.
const MAX_REASON = 120;
function readBill(pr, input) {
  if (!Array.isArray(input) || input.length === 0) invalid("Enter the bill: a price for every medicine");
  const byId = new Map();
  for (const p of input) {
    const mid = objectId(p?.medicineId, "Medicine");
    if (byId.has(mid)) invalid("The same medicine is listed twice");
    byId.set(mid, p);
  }
  const rejected = [];
  const priced = pr.items.map((l) => {
    const p = byId.get(l.medicineId.toString());
    if (!p) invalid(`Enter a price for ${l.medicineName}`);
    byId.delete(l.medicineId.toString());
    if (p.rejected === true) {
      const reason = str(p.reason);
      if (reason.length > MAX_REASON) invalid(`Reason for ${l.medicineName} is too long (at most ${MAX_REASON} characters)`);
      rejected.push({
        medicineId: l.medicineId,
        medicineName: l.medicineName,
        company: l.company,
        quantity: l.quantity,
        ...(sizeOf(l) > 1 ? { packSize: l.packSize } : {}),
        reason,
      });
      return null;
    }
    const unitPrice = round2(nonNegative(p.unitPrice, `Price of ${l.medicineName}`));
    if (unitPrice <= 0) invalid(`Price of ${l.medicineName} must be more than 0`);
    // unitPrice: per box on a line ordered by the box.
    return {
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      quantity: l.quantity,
      ...(sizeOf(l) > 1 ? { packSize: l.packSize } : {}),
      unitPrice,
      amount: round2(unitPrice * l.quantity),
    };
  });
  if (byId.size) invalid("That medicine is not on this order");
  const items = priced.filter(Boolean);
  if (items.length === 0) invalid("Every medicine is rejected: keep at least one on the bill, or ask the pharmacy to cancel the order");
  return { items, rejected, total: round2(items.reduce((s, x) => s + x.amount, 0)) };
}

// prices: [{ medicineId, purchaseCost?, salePrice?, packPrice? }] for medicines on
// the request. packPrice: the box sale price; empty or null: units per box x
// unit price; left out: unchanged.
function readPrices(pr, input) {
  if (input == null) return [];
  if (!Array.isArray(input)) invalid("Prices must be a list");
  const onRequest = new Map(pr.items.map((l) => [l.medicineId.toString(), l]));
  const seen = new Set();
  return input.map((p) => {
    const mid = objectId(p?.medicineId, "Medicine");
    const line = onRequest.get(mid);
    if (!line) invalid("That medicine is not on this purchase request");
    if (seen.has(mid)) invalid("The same medicine is listed twice");
    seen.add(mid);
    const num = (v, label) => (v === undefined || v === null || v === "" ? undefined : nonNegative(v, `${label} of ${line.medicineName}`));
    const purchaseCost = num(p.purchaseCost, "Purchase cost");
    const salePrice = num(p.salePrice, "Sale price");
    let packPrice;
    if (p && "packPrice" in p) {
      if (p.packPrice === null || p.packPrice === "") packPrice = null;
      else {
        packPrice = nonNegative(p.packPrice, `Box sale price of ${line.medicineName}`);
        if (packPrice <= 0) invalid(`Box sale price of ${line.medicineName} must be more than 0`);
      }
    }
    return {
      medicineId: mid,
      purchaseCost: purchaseCost === undefined ? undefined : Math.round(purchaseCost * 100) / 100,
      salePrice: salePrice === undefined ? undefined : Math.round(salePrice * 100) / 100,
      packPrice,
    };
  });
}

// stock: [{ medicineId, batchNo?, expiryDate, quantity? }], one for each bill
// line. Every line needs an expiry date; the batch number defaults to the
// order number, the quantity to the bill's (0 leaves that line out). On a line
// ordered by the box the quantity is boxes: the stock gets boxes x packSize
// units, at the box price / packSize each.
function readStock(pr, input) {
  if (!Array.isArray(input) || input.length === 0)
    invalid("Enter the expiry date of each medicine received, so it can be added to the stock");
  const byId = new Map(input.map((x) => [String(x?.medicineId), x]));
  const lines = pr.bill.items.map((l) => {
    const mid = l.medicineId.toString();
    const x = byId.get(mid);
    byId.delete(mid);
    if (!x) invalid(`Enter the expiry date of ${l.medicineName}`);
    const quantity = x.quantity === undefined || x.quantity === null || x.quantity === "" ? l.quantity : Number(x.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) invalid(`Quantity of ${l.medicineName} must be a whole number`);
    if (quantity === 0) return null;
    const expiryDate = validDate(x.expiryDate, `Expiry date of ${l.medicineName}`);
    if (isExpired(expiryDate)) invalid(`${l.medicineName}: that expiry date has passed`);
    const batchNo = str(x.batchNo) || pr.requestNo;
    if (batchNo.length > 40) invalid(`Batch number of ${l.medicineName} is too long`);
    const size = sizeOf(l);
    return {
      medicineId: mid,
      medicineName: l.medicineName,
      batchNo,
      expiryDate,
      quantity: quantity * size,
      ...(size > 1 ? { boxes: quantity, packSize: size } : {}),
      purchaseCost: round4(l.unitPrice / size),
    };
  });
  if (byId.size) invalid("That medicine is not on this order's bill");
  const kept = lines.filter(Boolean);
  if (kept.length === 0) invalid("Nothing to add: every quantity is 0");
  return kept;
}

// Put the received lines into the inventory, each as a batch at the bill's
// price, with a ledger row pointing at the order. Medicines must exist.
// Checked before anything changes: a typed batch number that already exists
// with another expiry would stop the stock half way.
async function checkBatches(lines) {
  const meds = await Medicine.find({ _id: { $in: lines.map((x) => x.medicineId) } }, { name: 1, batches: 1 }).lean();
  for (const x of lines) {
    const b = meds.find((m) => m._id.toString() === x.medicineId)?.batches.find((y) => y.batchNo.toLowerCase() === x.batchNo.toLowerCase());
    if (b && b.expiryDate !== x.expiryDate)
      conflict(`${x.medicineName}: batch ${b.batchNo} already exists with expiry ${b.expiryDate}. Use a different batch number.`);
  }
}

async function addReceivedStock(pr, lines, by, session) {
  for (const x of lines) {
    const m = await Medicine.findById(x.medicineId).session(session ?? null);
    if (!m) notFound(x.medicineName);
    const movement = addToBatch(m, { ...x, note: `From ${pr.requestNo}` }, by, "receipt");
    movement.refNo = pr.requestNo;
    await m.save({ session });
    await movement.save({ session });
  }
}

async function findVendor(vendorId) {
  const vendor = await User.findById(objectId(vendorId, "Vendor")).lean();
  if (!vendor || vendor.role !== USER_ROLE.VENDOR) notFound("Vendor");
  if (!vendor.isActive) invalid(`${vendor.name}'s account is disabled`);
  return vendor;
}
const medLabel = (l) => [l.medicineName ?? l.name, l.strength].filter(Boolean).join(" ") + ` by ${l.company}`;

// The admin's own order: medicines picked from the inventory, and new ones
// not in it yet, sent straight to a vendor (status ordered). No doctor.
// items: [{ medicineId, quantity, unit? } | { newMedicine: { name, company, formula, strength?, dosageForm?, packSize? }, quantity, unit? }]
// unit "box": the quantity is boxes (the medicine needs a box size).
async function createManual(req, res, key) {
  const vendor = await findVendor(req.body.vendorId);
  const items = byCompany(await manualItems(req.body.items));
  const by = userRef(req.user);
  const pr = await PurchaseRequest.create({
    requestNo: `PR-${pad(await nextSeq("purchaseRequest"), 4)}`,
    source: "staff",
    items,
    note: str(req.body.note),
    status: "ordered",
    vendor: userRef(vendor),
    orderBill: await orderBillOf(items, by),
    createdBy: by,
    history: [{ status: "ordered", at: new Date(), by }],
  });
  await markProcessed(key, req.user._id, "purchaseRequest", pr._id);
  return ok(res, forStaff(pr.toObject()), `${pr.requestNo} sent to ${vendor.name}`);
}

// Grouped by company, so each supplier's part reads as one block.
const byCompany = (items) =>
  [...items].sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));

// The lines of an order made by hand, checked, in the order given.
async function manualItems(input) {
  if (!Array.isArray(input) || input.length === 0) invalid("Add at least one medicine");
  const ids = input.filter((it) => !it?.newMedicine).map((it) => objectId(it?.medicineId, "Medicine"));
  if (new Set(ids).size !== ids.length) invalid("The same medicine is listed twice");
  const meds = await Medicine.find({ _id: { $in: ids } }).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));
  const newKeys = new Map();
  const items = input.map((it) => {
    if (it?.newMedicine) {
      const nm = it.newMedicine;
      const name = required(nm.name, "New medicine name");
      const dosageForm = str(nm.dosageForm);
      if (dosageForm && !DOSAGE_FORMS.includes(dosageForm)) invalid("Unknown dosage form");
      const { packSize: newPackSize } = readPack({ packSize: nm.packSize });
      const line = {
        medicineId: new mongoose.Types.ObjectId(),
        medicineName: name,
        company: required(nm.company, `Company of ${name}`),
        formula: required(nm.formula, `Formula of ${name}`),
        strength: str(nm.strength),
        dosageForm,
        soldQty: 0,
        quantity: positiveInt(it.quantity, `Quantity for ${name}`),
        ...packOf(it.unit, { packSize: newPackSize }, name),
        ...(newPackSize ? { newPackSize } : {}),
        newMedicine: true,
      };
      const k = Medicine.keyFor(line.medicineName, line.company, line.strength);
      if (newKeys.has(k)) invalid(`${medLabel(line)} is listed twice`);
      newKeys.set(k, line);
      return line;
    }
    const m = byId.get(objectId(it?.medicineId, "Medicine"));
    if (!m) notFound("Medicine");
    return {
      medicineId: m._id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      soldQty: 0,
      quantity: positiveInt(it.quantity, `Quantity for ${m.name}`),
      ...packOf(it.unit, m, m.name),
    };
  });
  if (newKeys.size) {
    const dup = await Medicine.findOne({ key: { $in: [...newKeys.keys()] } }).lean();
    if (dup) conflict(`${medLabel(dup)} is already in the inventory: pick it from the list`);
  }
  return items;
}

// The lines of a request made from a doctor's sales, checked, in the order given.
async function doctorItems(input) {
  if (!Array.isArray(input) || input.length === 0) invalid("Select at least one medicine");
  const ids = input.map((it) => objectId(it?.medicineId, "Medicine"));
  if (new Set(ids).size !== ids.length) invalid("The same medicine is listed twice");
  const meds = await Medicine.find({ _id: { $in: ids } }).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));
  return input.map((it, i) => {
    const m = byId.get(ids[i]);
    if (!m) notFound("Medicine");
    const sold = Number(it.soldQty);
    return {
      medicineId: m._id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      soldQty: Number.isInteger(sold) && sold > 0 ? sold : 0,
      quantity: positiveInt(it.quantity, `Quantity for ${m.name}`),
      ...packOf(it.unit, m, m.name),
    };
  });
}

async function readDoctorPeriod(req) {
  const isDoctor = req.user.role === USER_ROLE.DOCTOR;
  const doctor = isDoctor ? req.user : await User.findById(objectId(req.body.doctorId, "Doctor")).lean();
  if (!doctor || doctor.role !== USER_ROLE.DOCTOR) notFound("Doctor");
  const from = validDate(req.body.from, "From");
  const to = validDate(req.body.to, "To");
  if (from > to) invalid("From date must be before To date");
  return { doctor, from, to };
}

// GET /purchase-requests/doctors  (staff)
// Every active doctor with last month's prescription sales and open requests,
// for the list the pharmacist picks a doctor from.
exports.doctors = async (req, res) => {
  const { from, to } = monthRange(previousMonth());
  const [start] = dayRange(from);
  const [, end] = dayRange(to);
  const [doctors, sales, open, last] = await Promise.all([
    User.find({ role: USER_ROLE.DOCTOR, isActive: true }).sort({ name: 1 }).lean(),
    Sale.aggregate([
      { $match: { createdAt: { $gte: start, $lte: end }, "doctor._id": { $ne: null } } },
      { $unwind: "$items" },
      {
        $group: {
          _id: "$doctor._id",
          // Net of units the customer returned.
          units: { $sum: { $subtract: ["$items.quantity", { $ifNull: ["$items.returnedQty", 0] }] } },
          medicines: { $addToSet: "$items.medicineId" },
          sales: { $addToSet: "$_id" },
        },
      },
    ]),
    PurchaseRequest.aggregate([
      { $match: { ...CURRENT, status: { $in: OPEN } } },
      { $group: { _id: "$doctor._id", count: { $sum: 1 } } },
    ]),
    PurchaseRequest.aggregate([
      { $match: CURRENT },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$doctor._id", at: { $first: "$createdAt" }, requestNo: { $first: "$requestNo" } } },
    ]),
  ]);
  const find = (list, id) => list.find((x) => x._id?.toString() === id.toString());
  return ok(
    res,
    doctors.map((d) => {
      const s = find(sales, d._id);
      const l = find(last, d._id);
      return {
        doctor: { _id: d._id, name: d.name, email: d.email },
        lastMonth: { from, to, units: s?.units ?? 0, medicines: s?.medicines.length ?? 0, sales: s?.sales.length ?? 0 },
        openRequests: find(open, d._id)?.count ?? 0,
        lastRequest: l ? { at: l.at, requestNo: l.requestNo } : null,
      };
    }),
  );
};

// GET /purchase-requests?doctorId=&status=&search=   Doctors get only their own.
exports.list = async (req, res) => {
  const query = { ...CURRENT };
  const and = [];
  if (req.user.role === "doctor") query["doctor._id"] = req.user._id;
  else if (isVendor(req)) query["vendor._id"] = req.user._id;
  else {
    if (str(req.query.doctorId)) query["doctor._id"] = objectId(req.query.doctorId, "Doctor");
    if (str(req.query.vendorId)) query["vendor._id"] = objectId(req.query.vendorId, "Vendor");
    const source = str(req.query.source);
    if (source) {
      if (!SOURCE_QUERY[source]) invalid("Unknown source");
      and.push(SOURCE_QUERY[source]);
    }
    const payment = str(req.query.payment);
    if (payment) {
      if (payment !== "pending" && payment !== "paid") invalid("Unknown payment status");
      query["payment.status"] = payment;
    }
  }
  const status = str(req.query.status);
  if (status) {
    if (!PURCHASE_REQUEST_STATUS.includes(status)) invalid("Unknown status");
    query.status = status;
  }
  const rx = searchRegex(req.query.search);
  if (rx)
    and.push({
      $or: isVendor(req)
        ? [{ requestNo: rx }, { "items.medicineName": rx }, { "items.company": rx }]
        : [{ requestNo: rx }, { "doctor.name": rx }, { "vendor.name": rx }, { "items.medicineName": rx }, { "items.company": rx }],
    });
  if (and.length) query.$and = and;
  const list = await PurchaseRequest.find(query).sort({ createdAt: -1 }).limit(500).lean();
  return ok(res, list.map((pr) => show(req, pr)));
};

exports.get = async (req, res) => {
  const pr = await PurchaseRequest.findOne({ _id: objectId(req.params.id, "Purchase request"), ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  if (req.user.role === "doctor" && pr.doctor._id.toString() !== req.user.id)
    forbidden("This purchase request belongs to another doctor");
  if (isVendor(req)) {
    if (pr.vendor?._id?.toString() !== req.user.id) forbidden("This order was not sent to you");
    const meds = await Medicine.find({ _id: { $in: pr.items.map((l) => l.medicineId) } }, { purchaseCost: 1 }).lean();
    return ok(res, forVendor(pr, new Map(meds.map((m) => [m._id.toString(), m.purchaseCost]))));
  }
  return ok(res, show(req, pr));
};

// POST /purchase-requests  (staff)
// { doctorId, from, to, items[{ medicineId, quantity, soldQty? }], note?, clientRequestId }
exports.create = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, await PurchaseRequest.findById(prev).lean(), "Purchase request already created");

  // A doctor always requests in their own name, whatever doctorId says.
  const isDoctor = req.user.role === USER_ROLE.DOCTOR;
  if (!isDoctor && !str(req.body.doctorId)) return createManual(req, res, key);
  const { doctor, from, to } = await readDoctorPeriod(req);
  const items = byCompany(await doctorItems(req.body.items));

  const by = userRef(req.user);
  const pr = await PurchaseRequest.create({
    requestNo: `PR-${pad(await nextSeq("purchaseRequest"), 4)}`,
    source: isDoctor ? "doctor" : "staff",
    doctor: userRef(doctor),
    period: { from, to },
    items,
    note: str(req.body.note),
    createdBy: by,
    history: [{ status: "pending", at: new Date(), by }],
  });
  await markProcessed(key, req.user._id, "purchaseRequest", pr._id);
  return ok(res, show(req, pr.toObject()), `Purchase request ${pr.requestNo} created`);
};

// POST /purchase-requests/split  (admin)
// The same body as POST /purchase-requests, but each line has its own
// vendorId (its default or cheapest vendor, or the admin's choice): one
// request per vendor.
//   with doctorId: pending requests from the doctor's sales, each for one
//     vendor (plannedVendor); lines with no vendor make one request without.
//   without: orders sent straight to each vendor; every line needs a vendor.
// Everything is checked before anything is made. A retry with the same
// clientRequestId returns what was made the first time.
exports.createSplit = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const fromDoctor = !!str(req.body.doctorId);
  const input = Array.isArray(req.body.items) ? req.body.items : [];
  if (input.length === 0) invalid("Add at least one medicine");
  const vendorOf = input.map((it) => str(it?.vendorId));
  if (!fromDoctor && vendorOf.some((v) => !v)) invalid("Choose a vendor for every medicine");
  const vendors = new Map();
  for (const v of new Set(vendorOf.filter(Boolean))) vendors.set(v, await findVendor(v));
  const period = fromDoctor ? await readDoctorPeriod(req) : null;
  const all = fromDoctor ? await doctorItems(input) : await manualItems(input);
  const groups = new Map(); // vendorId ('' = none) -> lines, in the order first named
  all.forEach((line, i) => {
    const g = groups.get(vendorOf[i]) ?? [];
    g.push(line);
    groups.set(vendorOf[i], g);
  });

  const by = userRef(req.user);
  const note = str(req.body.note);
  const made = [];
  for (const [v, lines] of groups) {
    const gkey = key ? `${key}#${v || "none"}` : "";
    const prev = await findProcessed(gkey, req.user._id);
    if (prev) {
      made.push(await PurchaseRequest.findById(prev).lean());
      continue;
    }
    const vendor = v ? vendors.get(v) : null;
    const items = byCompany(lines);
    const requestNo = `PR-${pad(await nextSeq("purchaseRequest"), 4)}`;
    const pr = await PurchaseRequest.create(
      fromDoctor
        ? {
            requestNo,
            source: "staff",
            doctor: userRef(period.doctor),
            period: { from: period.from, to: period.to },
            items,
            note,
            ...(vendor ? { plannedVendor: userRef(vendor) } : {}),
            createdBy: by,
            history: [{ status: "pending", at: new Date(), by }],
          }
        : {
            requestNo,
            source: "staff",
            items,
            note,
            status: "ordered",
            vendor: userRef(vendor),
            orderBill: await orderBillOf(items, by),
            createdBy: by,
            history: [{ status: "ordered", at: new Date(), by }],
          },
    );
    await markProcessed(gkey, req.user._id, "purchaseRequest", pr._id);
    made.push(pr.toObject());
  }
  const who = (p) => p.vendor?.name ?? p.plannedVendor?.name ?? "no vendor";
  const msg = fromDoctor
    ? made.length === 1
      ? `Purchase request ${made[0].requestNo} created (${who(made[0])})`
      : `${made.length} purchase requests created: ${made.map((p) => `${p.requestNo} (${who(p)})`).join(", ")}`
    : made.map((p) => `${p.requestNo} sent to ${p.vendor.name}`).join(" · ");
  return ok(res, made.map(forStaff), msg);
};

// PUT /purchase-requests/:id/status  { status, ... }
// Vendor orders: admin sends it (ordered, vendorId); the vendor accepts it,
// then dispatches it with a bill ([{ medicineId, unitPrice }]); the admin
// receives it (paid: true or the payment stays pending; the bill's prices
// become the purchase cost, prices[{ medicineId, salePrice }] may change sale
// prices, updateStock gives stock on the shelf the new cost).
// Doctor requests: the admin approves and receives it; no vendor or bill.
exports.updateStatus = async (req, res) => {
  const id = objectId(req.params.id, "Purchase request");
  const status = str(req.body.status);
  if (!PURCHASE_REQUEST_STATUS.includes(status)) invalid("Unknown status");
  const pr = await PurchaseRequest.findOne({ _id: id, ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  const source = sourceOf(pr);
  if (isVendor(req)) {
    if (pr.vendor?._id?.toString() !== req.user.id) forbidden("This order was not sent to you");
    if (!Object.values(VENDOR_MOVES).includes(status)) forbidden("A vendor can only accept an order sent to them, then dispatch it");
  } else if (status === "accepted" || status === "dispatched") forbidden("Only the vendor accepts and dispatches an order");
  if (!(NEXT[source][pr.status] ?? []).includes(status)) {
    const what = source === "doctor" ? "doctor's request" : "vendor order";
    conflict(`A ${pr.status} ${what} cannot be marked ${status}`);
  }
  const set = { status };
  if (!pr.source) set.source = source;
  // Ordering means sending it to one vendor.
  if (status === "ordered") {
    // The vendor it was made for, unless the admin picks another.
    set.vendor = userRef(await findVendor(str(req.body.vendorId) || pr.plannedVendor?._id?.toString()));
    set.orderBill = await orderBillOf(pr.items, userRef(req.user));
  }
  if (status === "dispatched") set.bill = { ...readBill(pr, req.body.bill), at: new Date(), by: userRef(req.user) };
  // Receiving a vendor order: the bill's prices become the purchase cost.
  let prices = [];
  let stock = null; // lines to put into the inventory (vendor orders)
  if (status === "received" && source === "staff") {
    if (!pr.bill) conflict("This order has no bill from the vendor yet");
    const asked = new Map(readPrices(pr, req.body.prices).map((p) => [p.medicineId, p]));
    const sale = new Map([...asked].map(([k, p]) => [k, p.salePrice]));
    // The bill's price is per box on a line ordered by the box: the cost is per unit.
    prices = pr.bill.items.map((l) => ({
      medicineId: l.medicineId.toString(),
      purchaseCost: round4(l.unitPrice / sizeOf(l)),
      salePrice: sale.get(l.medicineId.toString()),
      packPrice: asked.get(l.medicineId.toString())?.packPrice,
    }));
    // A medicine whose cost changed on the bill needs a new sale price too.
    const meds = await Medicine.find({ _id: { $in: prices.map((p) => p.medicineId) } }, { name: 1, purchaseCost: 1, salePrice: 1 }).lean();
    const byId = new Map(meds.map((m) => [m._id.toString(), m]));
    const missing = prices
      .map((p) => ({ p, m: byId.get(p.medicineId) }))
      .filter(({ p, m }) => m && p.purchaseCost !== m.purchaseCost && (p.salePrice === undefined || p.salePrice === m.salePrice))
      .map(({ m }) => m.name);
    if (missing.length)
      invalid(`Set a new sale price for ${missing.join(", ")}: the cost changed on the bill`);
    // New medicines join the inventory now, so they need a sale price.
    // Only what is on the bill arrives: a rejected line is left out.
    const onBill = new Set(pr.bill.items.map((l) => l.medicineId.toString()));
    const fresh = pr.items.filter((l) => l.newMedicine && onBill.has(l.medicineId.toString()) && !byId.has(l.medicineId.toString()));
    const unpriced = fresh.filter((l) => !(sale.get(l.medicineId.toString()) > 0)).map((l) => l.medicineName);
    if (unpriced.length) invalid(`Set a sale price for the new medicine(s) ${unpriced.join(", ")}`);
    const taken = await Medicine.findOne({ key: { $in: fresh.map((l) => Medicine.keyFor(l.medicineName, l.company, l.strength)) } }).lean();
    if (taken) conflict(`${medLabel(taken)} was added to the inventory after this order was made. Remove it there or rename it, then receive again.`);
    stock = readStock(pr, req.body.stock);
    await checkBatches(stock);
    set.stockReceived = stock;
    set.stockReceivedAt = new Date();
    const paid = req.body.paid === true;
    set.payment = paid ? { status: "paid", paidAt: new Date(), paidBy: userRef(req.user) } : { status: "pending" };
  }
  const updateStock = req.body.updateStock === true;

  const updated = await runTxn(async (session) => {
    // Conditional on the status read above, so two clicks cannot both apply.
    const u = await PurchaseRequest.findOneAndUpdate(
      { _id: id, status: pr.status },
      { $set: set, $push: { history: { status, at: new Date(), by: userRef(req.user) } } },
      { new: true, session },
    ).lean();
    if (!u) conflict("This purchase request was changed by someone else. Reload and try again.");
    if (prices.length === 0) return u;
    // The bill is what this vendor charges now: their price list follows it.
    await learnPrices(
      pr.vendor?._id,
      prices.map((p) => ({ medicineId: p.medicineId, price: p.purchaseCost })),
      userRef(req.user),
      session,
    );
    const done = [];
    const finish = async () => {
      // Stock goes in after the prices, so new medicines exist by then.
      if (stock) await addReceivedStock(pr, stock, req.user, session);
      if (done.length === 0) return u;
      return PurchaseRequest.findByIdAndUpdate(id, { $set: { priceUpdates: done } }, { new: true, session }).lean();
    };
    for (const p of prices) {
      const m = await Medicine.findById(p.medicineId).session(session ?? null);
      if (!m) {
        // A new medicine on the order: added with the bill's cost and its sale price.
        const line = pr.items.find((l) => l.medicineId.toString() === p.medicineId);
        if (!line?.newMedicine) continue;
        const added = new Medicine({
          _id: line.medicineId,
          name: line.medicineName,
          company: line.company,
          formula: line.formula,
          strength: line.strength,
          dosageForm: line.dosageForm,
          purchaseCost: p.purchaseCost,
          salePrice: p.salePrice,
          packSize: line.newPackSize ?? 0,
          packPrice: line.newPackSize ? (p.packPrice ?? null) : null,
          minStock: 0,
          key: Medicine.keyFor(line.medicineName, line.company, line.strength),
          priceHistory: [
            { changedBy: req.user.name, purchaseCost: p.purchaseCost, salePrice: p.salePrice, packPrice: added0(line, p) },
          ],
        });
        await added.save({ session });
        done.push({
          medicineId: added._id,
          medicineName: added.name,
          oldPurchaseCost: 0,
          purchaseCost: added.purchaseCost,
          oldSalePrice: 0,
          salePrice: added.salePrice,
          ...(added.packPrice != null ? { packPrice: added.packPrice } : {}),
          stockUpdated: 0,
          added: true,
        });
        continue;
      }
      const change = {
        medicineId: m._id,
        medicineName: m.name,
        oldPurchaseCost: m.purchaseCost,
        purchaseCost: p.purchaseCost ?? m.purchaseCost,
        oldSalePrice: m.salePrice,
        salePrice: p.salePrice ?? m.salePrice,
        stockUpdated: 0,
      };
      // A box price only means something on a medicine with a box size.
      const oldPack = m.packPrice ?? null;
      const newPack = p.packPrice === undefined || !(m.packSize >= 2) ? oldPack : p.packPrice;
      if (newPack !== oldPack) Object.assign(change, { oldPackPrice: oldPack ?? undefined, packPrice: newPack ?? undefined });
      if (change.purchaseCost === change.oldPurchaseCost && change.salePrice === change.oldSalePrice && newPack === oldPack)
        continue;
      m.purchaseCost = change.purchaseCost;
      m.salePrice = change.salePrice;
      m.packPrice = newPack;
      m.priceHistory.push({
        changedBy: req.user.name,
        purchaseCost: m.purchaseCost,
        salePrice: m.salePrice,
        packPrice: newPack ?? undefined,
      });
      // Stock already on the shelf takes the new cost too, when asked.
      if (updateStock && change.purchaseCost !== change.oldPurchaseCost)
        for (const b of m.batches)
          if (b.quantity > 0) {
            b.purchaseCost = change.purchaseCost;
            change.stockUpdated += b.quantity;
          }
      await m.save({ session });
      done.push(change);
    }
    return finish();
  });
  const money = (n) => `Rs ${n.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  let msg = `${updated.requestNo} marked ${status}`;
  if (status === "ordered") msg = `${updated.requestNo} sent to ${updated.vendor.name}`;
  else if (status === "accepted") msg = `${updated.requestNo} accepted`;
  else if (status === "dispatched") {
    const n = updated.bill.rejected?.length ?? 0;
    msg = `${updated.requestNo} dispatched · bill ${money(updated.bill.total)}${n ? ` · ${n} medicine(s) rejected` : ""}`;
  }
  else if (status === "received" && source === "staff")
    msg = `${updated.requestNo} received · payment ${updated.payment.status}${updated.priceUpdates?.length ? ` · ${updated.priceUpdates.length} price(s) updated` : ""} · ${updated.stockReceived.length} medicine(s) added to stock`;
  return ok(res, show(req, updated), msg);
};

// POST /purchase-requests/:id/stock  { stock: [...] }  (admin)
// For a vendor order received before receiving added stock: puts its lines
// into the inventory once.
exports.addStock = async (req, res) => {
  const id = objectId(req.params.id, "Purchase request");
  const pr = await PurchaseRequest.findOne({ _id: id, ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  if (sourceOf(pr) !== "staff" || pr.status !== "received" || !pr.bill) conflict("Only a received vendor order can be added to stock");
  if (pr.stockReceived?.length) conflict(`${pr.requestNo} is already in the stock`);
  const stock = readStock(pr, req.body.stock);
  await checkBatches(stock);
  const updated = await runTxn(async (session) => {
    const u = await PurchaseRequest.findOneAndUpdate(
      { _id: id, $or: [{ stockReceived: { $exists: false } }, { stockReceived: { $size: 0 } }] },
      { $set: { stockReceived: stock, stockReceivedAt: new Date() } },
      { new: true, session },
    ).lean();
    if (!u) conflict(`${pr.requestNo} is already in the stock`);
    await addReceivedStock(pr, stock, req.user, session);
    return u;
  });
  return ok(res, show(req, updated), `${updated.requestNo}: ${stock.length} medicine(s) added to stock`);
};

// PUT /purchase-requests/:id/payment  { paid: true }  (admin)
// Marks a received vendor order's bill paid, when it was left pending.
exports.markPaid = async (req, res) => {
  const id = objectId(req.params.id, "Purchase request");
  if (req.body.paid !== true) invalid("Send paid: true to mark the bill paid");
  const pr = await PurchaseRequest.findOne({ _id: id, ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  if (pr.status !== "received" || !pr.payment) conflict("Only a received vendor order has a bill to pay");
  if (pr.payment.status === "paid") conflict(`${pr.requestNo} is already paid`);
  const u = await PurchaseRequest.findOneAndUpdate(
    { _id: id, "payment.status": "pending" },
    { $set: { payment: { status: "paid", paidAt: new Date(), paidBy: userRef(req.user) } } },
    { new: true },
  ).lean();
  if (!u) conflict("This purchase request was changed by someone else. Reload and try again.");
  return ok(res, forStaff(u), `${u.requestNo} bill marked paid`);
};

module.exports = wrapAll(exports);
