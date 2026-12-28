const PurchaseRequest = require("../../models/PurchaseRequest");
const Medicine = require("../../models/Medicine");
const Sale = require("../../models/Sale");
const User = require("../../models/User");
const { PURCHASE_REQUEST_STATUS, USER_ROLE } = require("../../constants");
const { conflict, forbidden, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { nextSeq, pad } = require("../../helpers/counters");
const { dayRange } = require("../../helpers/dates");
const { monthRange, previousMonth } = require("../../helpers/doctorRecord");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { userRef } = require("../../helpers/stock");
const { objectId, positiveInt, searchRegex, str, validDate } = require("../../helpers/validate");

const { CURRENT } = PurchaseRequest;

// Which status can follow which.
const NEXT = {
  pending: ["ordered", "cancelled"],
  ordered: ["received", "cancelled"],
  received: [],
  cancelled: [],
};
const OPEN = ["pending", "ordered"];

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
          units: { $sum: "$items.quantity" },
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
  if (req.user.role === "doctor") query["doctor._id"] = req.user._id;
  else if (str(req.query.doctorId)) query["doctor._id"] = objectId(req.query.doctorId, "Doctor");
  const status = str(req.query.status);
  if (status) {
    if (!PURCHASE_REQUEST_STATUS.includes(status)) invalid("Unknown status");
    query.status = status;
  }
  const rx = searchRegex(req.query.search);
  if (rx) query.$or = [{ requestNo: rx }, { "doctor.name": rx }, { "items.medicineName": rx }, { "items.company": rx }];
  return ok(res, await PurchaseRequest.find(query).sort({ createdAt: -1 }).limit(500).lean());
};

exports.get = async (req, res) => {
  const pr = await PurchaseRequest.findOne({ _id: objectId(req.params.id, "Purchase request"), ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  if (req.user.role === "doctor" && pr.doctor._id.toString() !== req.user.id)
    forbidden("This purchase request belongs to another doctor");
  return ok(res, pr);
};

// POST /purchase-requests  (staff)
// { doctorId, from, to, items[{ medicineId, quantity, soldQty? }], note?, clientRequestId }
exports.create = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, await PurchaseRequest.findById(prev).lean(), "Purchase request already created");

  const doctor = await User.findById(objectId(req.body.doctorId, "Doctor")).lean();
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
    doctor: userRef(doctor),
    period: { from, to },
    items,
    note: str(req.body.note),
    createdBy: by,
    history: [{ status: "pending", at: new Date(), by }],
  });
  await markProcessed(key, req.user._id, "purchaseRequest", pr._id);
  return ok(res, pr, `Purchase request ${pr.requestNo} created`);
};

// PUT /purchase-requests/:id/status  { status }  (staff)
exports.updateStatus = async (req, res) => {
  const id = objectId(req.params.id, "Purchase request");
  const status = str(req.body.status);
  if (!PURCHASE_REQUEST_STATUS.includes(status)) invalid("Unknown status");
  const pr = await PurchaseRequest.findOne({ _id: id, ...CURRENT }).lean();
  if (!pr) notFound("Purchase request");
  if (!NEXT[pr.status].includes(status)) conflict(`A ${pr.status} purchase request cannot be marked ${status}`);
  // Conditional on the status read above, so two clicks cannot both apply.
  const updated = await PurchaseRequest.findOneAndUpdate(
    { _id: id, status: pr.status },
    { $set: { status }, $push: { history: { status, at: new Date(), by: userRef(req.user) } } },
    { new: true },
  ).lean();
  if (!updated) conflict("This purchase request was changed by someone else. Reload and try again.");
  return ok(res, updated, `${updated.requestNo} marked ${status}`);
};

module.exports = wrapAll(exports);
