// Bills from the bill counter. A bill is priced and checked against stock when
// it is made, but takes no stock and no money: it waits as a pending bill until
// the cash counter pays it (POST /sales with billId), which makes the sale.
const Bill = require("../../models/Bill");
const Medicine = require("../../models/Medicine");
const Patient = require("../../models/Patient");
const User = require("../../models/User");
const { conflict, forbidden, invalid, notFound, ok, wrapAll } = require("../../helpers/http");
const { findProcessed, markProcessed } = require("../../helpers/idempotency");
const { billNoOf, nextSeq } = require("../../helpers/counters");
const { maxDiscountPercent, readDiscount } = require("../../helpers/discount");
const { boxPriceOf, hasBox, packText } = require("../../helpers/pack");
const { patientRef, userRef, withStock } = require("../../helpers/stock");
const { counterOf, ownShift, requireBillShift } = require("../../helpers/shift");
const { dayRange } = require("../../helpers/dates");
const { runTxn } = require("../../helpers/txn");
const { objectId, searchRegex, str } = require("../../helpers/validate");
const { BILL_STATUS, USER_ROLE } = require("../../constants");

const round2 = (n) => Math.round(n * 100) / 100;
const wholeOrZero = (v, label) => {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) invalid(`${label} must be a whole number`);
  return n;
};

/** The lines of a bill, priced now and checked against the stock there is. */
async function priceLines(items, session) {
  if (!Array.isArray(items) || items.length === 0) invalid("Add at least one medicine");
  const merged = new Map();
  for (const it of items) {
    const id = objectId(it?.medicineId, "Medicine");
    const loose = wholeOrZero(it?.quantity, "Quantity");
    const boxes = wholeOrZero(it?.boxes, "Boxes");
    if (loose + boxes === 0) invalid("Quantity must be a whole number greater than 0");
    const prev = merged.get(id) ?? { loose: 0, boxes: 0 };
    merged.set(id, { loose: prev.loose + loose, boxes: prev.boxes + boxes });
  }
  const meds = await Medicine.find({ _id: { $in: [...merged.keys()] } }).session(session ?? null).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));
  const lines = [];
  for (const [id, want] of merged) {
    const m = byId.get(id);
    if (!m) notFound("Medicine");
    if (want.boxes && !hasBox(m)) invalid(`${m.name} is not sold by the box`);
    const qty = want.boxes * (m.packSize ?? 0) + want.loose;
    const { availableQty } = withStock(m);
    if (qty > availableQty)
      conflict(
        availableQty === 0
          ? `${m.name} is out of stock`
          : `Only ${availableQty} unit(s) of ${m.name} available${hasBox(m) ? ` (${packText(availableQty, m.packSize)})` : ""}, ${qty} requested`,
      );
    const boxPrice = want.boxes ? boxPriceOf(m) : undefined;
    lines.push({
      medicineId: m._id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      quantity: want.loose,
      boxes: want.boxes,
      ...(want.boxes ? { packSize: m.packSize, boxPrice } : {}),
      unitPrice: m.salePrice,
      lineTotal: round2(m.salePrice * want.loose + (want.boxes ? want.boxes * boxPrice : 0)),
    });
  }
  return lines;
}

const ymd = (v, label) => {
  const s = str(v);
  if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) invalid(`${label} is not a valid date`);
  return s;
};

// GET /bills?status=&mine=&from=&to=&search=
// status: pending (the cash counter's list, oldest first), paid or cancelled.
// mine=1: the bills the user made (a bill counter's own list, newest first).
exports.list = async (req, res) => {
  const query = {};
  const status = str(req.query.status);
  if (status) {
    if (!BILL_STATUS.includes(status)) invalid("Unknown bill status");
    query.status = status;
  }
  if (["1", "true"].includes(str(req.query.mine))) query["createdBy._id"] = req.user._id;
  const from = ymd(req.query.from, "From");
  const to = ymd(req.query.to, "To") || from;
  if (from) query.createdAt = { $gte: dayRange(from)[0], $lte: dayRange(to)[1] };
  const rx = searchRegex(req.query.search);
  if (rx) query.$or = [{ billNo: rx }, { "patient.name": rx }, { "patient.phone": rx }, { "createdBy.name": rx }];
  // Pending bills wait in a queue: the oldest comes first.
  const sort = status === "pending" ? { createdAt: 1 } : { createdAt: -1 };
  return ok(res, await Bill.find(query).sort(sort).limit(200).lean());
};

// GET /bills/:id
exports.get = async (req, res) => {
  const bill = await Bill.findById(objectId(req.params.id, "Bill")).lean();
  if (!bill) notFound("Bill");
  return ok(res, bill);
};

// POST /bills  { patientId?, doctorId?, items[{ medicineId, quantity, boxes }],
// discountPercent?, clientRequestId }   Made at the bill counter; sent to the
// cash counter as a pending bill.
exports.create = async (req, res) => {
  const key = str(req.body.clientRequestId);
  const prev = await findProcessed(key, req.user._id);
  if (prev) return ok(res, await Bill.findById(prev).lean(), "Bill already sent");
  const shift = await requireBillShift(req.user);

  let patient = null;
  if (req.body.patientId) {
    patient = await Patient.findById(objectId(req.body.patientId, "Patient")).lean();
    if (!patient) notFound("Patient");
  }
  let doctor = null;
  if (req.body.doctorId) {
    doctor = await User.findById(objectId(req.body.doctorId, "Doctor")).lean();
    if (!doctor || doctor.role !== "doctor") notFound("Doctor");
    if (!doctor.isActive) invalid(`${doctor.name}'s account is disabled`);
  }
  const items = await priceLines(req.body.items);
  const subTotal = round2(items.reduce((s, l) => s + l.lineTotal, 0));
  const off = readDiscount({ discountPercent: req.body.discountPercent }, subTotal, await maxDiscountPercent());

  const bill = await runTxn(async (session) => {
    const [b] = await Bill.create(
      [
        {
          billNo: billNoOf(await nextSeq("bill", session)),
          createdBy: userRef(req.user),
          shiftId: shift._id,
          patient: patient ? patientRef(patient) : null,
          doctor: doctor ? userRef(doctor) : null,
          items,
          subTotal,
          ...(off.amount > 0 ? { discount: off.amount, discountPercent: off.percent } : {}),
          total: round2(subTotal - off.amount),
        },
      ],
      { session },
    );
    await markProcessed(key, req.user._id, "bill", b._id, session);
    return b.toObject();
  });
  return ok(res, bill, `${bill.billNo} sent to the cash counter`);
};

// POST /bills/:id/cancel   A pending bill that will not be paid. By the one who
// made it, the cash counter or an admin.
exports.cancel = async (req, res) => {
  const bill = await Bill.findById(objectId(req.params.id, "Bill")).lean();
  if (!bill) notFound("Bill");
  const mine = bill.createdBy._id.toString() === req.user._id.toString();
  if (!mine && req.user.role !== USER_ROLE.ADMIN) {
    const own = await ownShift(req.user);
    if (!own || counterOf(own) !== "cash") forbidden("Only the cash counter, an admin or whoever made the bill can cancel it");
  }
  const done = await Bill.findOneAndUpdate(
    { _id: bill._id, status: "pending" },
    { $set: { status: "cancelled", cancelledAt: new Date(), cancelledBy: userRef(req.user) } },
    { new: true },
  ).lean();
  if (!done) conflict(`${bill.billNo} is already ${(await Bill.findById(bill._id).lean())?.status ?? "gone"}`);
  return ok(res, done, `${bill.billNo} cancelled`);
};

module.exports = wrapAll(exports);
