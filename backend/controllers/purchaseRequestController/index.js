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
const forDoctor = ({ bill, payment, priceUpdates, ...pr }) => ({ ...pr, source: sourceOf(pr) });
// What a vendor sees: the order itself, not whose prescriptions it came from.
const forVendor = (pr, lastPrices) => ({
  _id: pr._id,
  requestNo: pr.requestNo,
  status: pr.status,
  vendor: pr.vendor,
  note: pr.note,
  // lastPrice: what the pharmacy paid last time, a starting point for the bill.
  items: pr.items.map(({ soldQty, ...l }) => (lastPrices ? { ...l, lastPrice: lastPrices.get(l.medicineId.toString()) ?? 0 } : l)),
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

// bill: [{ medicineId, unitPrice }], one for every line of the order.
function readBill(pr, input) {
  if (!Array.isArray(input) || input.length === 0) invalid("Enter the bill: a price for every medicine");
  const byId = new Map();
  for (const p of input) {
    const mid = objectId(p?.medicineId, "Medicine");
    if (byId.has(mid)) invalid("The same medicine is listed twice");
    byId.set(mid, p);
  }
  const items = pr.items.map((l) => {
    const p = byId.get(l.medicineId.toString());
    if (!p) invalid(`Enter a price for ${l.medicineName}`);
    byId.delete(l.medicineId.toString());
    const unitPrice = round2(nonNegative(p.unitPrice, `Price of ${l.medicineName}`));
    if (unitPrice <= 0) invalid(`Price of ${l.medicineName} must be more than 0`);
    return { medicineId: l.medicineId, medicineName: l.medicineName, quantity: l.quantity, unitPrice, amount: round2(unitPrice * l.quantity) };
  });
  if (byId.size) invalid("That medicine is not on this order");
  return { items, total: round2(items.reduce((s, x) => s + x.amount, 0)) };
}

// prices: [{ medicineId, purchaseCost?, salePrice? }] for medicines on the request.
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
    return { medicineId: mid, purchaseCost: purchaseCost === undefined ? undefined : Math.round(purchaseCost * 100) / 100, salePrice: salePrice === undefined ? undefined : Math.round(salePrice * 100) / 100 };
  });
}

// stock: [{ medicineId, batchNo?, expiryDate, quantity? }], one for each bill
// line. Every line needs an expiry date; the batch number defaults to the
// order number, the quantity to the bill's (0 leaves that line out).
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
    return { medicineId: mid, medicineName: l.medicineName, batchNo, expiryDate, quantity, purchaseCost: l.unitPrice };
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
// items: [{ medicineId, quantity } | { newMedicine: { name, company, formula, strength?, dosageForm? }, quantity }]
async function createManual(req, res, key) {
  const vendor = await findVendor(req.body.vendorId);
  const input = Array.isArray(req.body.items) ? req.body.items : [];
  if (input.length === 0) invalid("Add at least one medicine");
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
      const line = {
        medicineId: new mongoose.Types.ObjectId(),
        medicineName: name,
        company: required(nm.company, `Company of ${name}`),
        formula: required(nm.formula, `Formula of ${name}`),
        strength: str(nm.strength),
        dosageForm,
        soldQty: 0,
        quantity: positiveInt(it.quantity, `Quantity for ${name}`),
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
    };
  });
  if (newKeys.size) {
    const dup = await Medicine.findOne({ key: { $in: [...newKeys.keys()] } }).lean();
    if (dup) conflict(`${medLabel(dup)} is already in the inventory: pick it from the list`);
  }
  items.sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));
  const by = userRef(req.user);
  const pr = await PurchaseRequest.create({
    requestNo: `PR-${pad(await nextSeq("purchaseRequest"), 4)}`,
    source: "staff",
    items,
    note: str(req.body.note),
    status: "ordered",
    vendor: userRef(vendor),
    createdBy: by,
    history: [{ status: "ordered", at: new Date(), by }],
  });
  await markProcessed(key, req.user._id, "purchaseRequest", pr._id);
  return ok(res, forStaff(pr.toObject()), `${pr.requestNo} sent to ${vendor.name}`);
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
  const doctor = isDoctor ? req.user : await User.findById(objectId(req.body.doctorId, "Doctor")).lean();
  if (!doctor || doctor.role !== USER_ROLE.DOCTOR) notFound("Doctor");
  const from = validDate(req.body.from, "From");
  const to = validDate(req.body.to, "To");
  if (from > to) invalid("From date must be before To date");

  const input = Array.isArray(req.body.items) ? req.body.items : [];
  if (input.length === 0) invalid("Select at least one medicine");
  const ids = input.map((it) => objectId(it?.medicineId, "Medicine"));
  if (new Set(ids).size !== ids.length) invalid("The same medicine is listed twice");
  const meds = await Medicine.find({ _id: { $in: ids } }).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));
  const items = input.map((it, i) => {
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
    };
  });
  // Grouped by company, so each supplier's part reads as one block.
  items.sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));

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
  if (status === "ordered") set.vendor = userRef(await findVendor(req.body.vendorId));
  if (status === "dispatched") set.bill = { ...readBill(pr, req.body.bill), at: new Date(), by: userRef(req.user) };
  // Receiving a vendor order: the bill's prices become the purchase cost.
  let prices = [];
  let stock = null; // lines to put into the inventory (vendor orders)
  if (status === "received" && source === "staff") {
    if (!pr.bill) conflict("This order has no bill from the vendor yet");
    const sale = new Map(readPrices(pr, req.body.prices).map((p) => [p.medicineId, p.salePrice]));
    prices = pr.bill.items.map((l) => ({ medicineId: l.medicineId.toString(), purchaseCost: l.unitPrice, salePrice: sale.get(l.medicineId.toString()) }));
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
    const fresh = pr.items.filter((l) => l.newMedicine && !byId.has(l.medicineId.toString()));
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
          minStock: 0,
          key: Medicine.keyFor(line.medicineName, line.company, line.strength),
          priceHistory: [{ changedBy: req.user.name, purchaseCost: p.purchaseCost, salePrice: p.salePrice }],
        });
        await added.save({ session });
        done.push({
          medicineId: added._id,
          medicineName: added.name,
          oldPurchaseCost: 0,
          purchaseCost: added.purchaseCost,
          oldSalePrice: 0,
          salePrice: added.salePrice,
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
      if (change.purchaseCost === change.oldPurchaseCost && change.salePrice === change.oldSalePrice) continue;
      m.purchaseCost = change.purchaseCost;
      m.salePrice = change.salePrice;
      m.priceHistory.push({ changedBy: req.user.name, purchaseCost: m.purchaseCost, salePrice: m.salePrice });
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
  else if (status === "dispatched") msg = `${updated.requestNo} dispatched · bill ${money(updated.bill.total)}`;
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
