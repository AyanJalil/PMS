// Everything that changes stock quantities lives here. Only a sale reduces
// stock, and every sale goes through createSale().
const Medicine = require("../models/Medicine");
const Patient = require("../models/Patient");
const User = require("../models/User");
const Sale = require("../models/Sale");
const StockMovement = require("../models/StockMovement");
const { appConfig } = require("../configs/app.config");
const { invoiceNoOf, nextSeq } = require("./counters");
const { today, daysUntil, isExpired } = require("./dates");
const { conflict, invalid, notFound } = require("./http");
const { positiveInt, objectId, str } = require("./validate");
const { PAYMENT_METHODS } = require("../constants");

const round2 = (n) => Math.round(n * 100) / 100;
const costOf = (used) => used.reduce((s, u) => s + u.quantity * (u.purchaseCost ?? 0), 0);

/** A medicine (lean or document) plus its computed stock figures. */
function withStock(m) {
  const doc = typeof m.toObject === "function" ? m.toObject() : m;
  const t = today();
  let availableQty = 0;
  let expiredQty = 0;
  let nearExpiryQty = 0;
  let nearestExpiry = null;
  for (const b of doc.batches) {
    if (b.quantity <= 0) continue;
    if (isExpired(b.expiryDate)) {
      expiredQty += b.quantity;
      continue;
    }
    availableQty += b.quantity;
    if (daysUntil(b.expiryDate, t) <= appConfig.nearExpiryDays) nearExpiryQty += b.quantity;
    if (!nearestExpiry || b.expiryDate < nearestExpiry) nearestExpiry = b.expiryDate;
  }
  return {
    ...doc,
    availableQty,
    expiredQty,
    nearExpiryQty,
    nearestExpiry,
    isLowStock: availableQty <= doc.minStock,
  };
}

/** Doctors see what they need to prescribe, not the pharmacy's costs. */
function forRole(m, role) {
  if (role !== "doctor") return m;
  return {
    ...m,
    purchaseCost: 0,
    priceHistory: [],
    batches: m.batches
      .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
      .map((b) => ({ ...b, purchaseCost: 0 })),
  };
}

const patientRef = (p) => ({ _id: p._id, name: p.name, phone: p.phone, identifier: p.identifier });
const userRef = (u) => ({ _id: u._id ?? u.id, name: u.name });

/**
 * Add units to a batch (new or existing, same expiry) and write the ledger row.
 * `medicine` is a mongoose document; the caller saves it.
 */
function addToBatch(medicine, input, by, reason) {
  const existing = medicine.batches.find(
    (b) => b.batchNo.toLowerCase() === input.batchNo.toLowerCase(),
  );
  if (existing) {
    if (existing.expiryDate !== input.expiryDate)
      conflict(
        `Batch ${existing.batchNo} already exists with expiry ${existing.expiryDate}. Use a different batch number.`,
      );
    existing.quantity += input.quantity;
    existing.purchaseCost = input.purchaseCost;
  } else {
    medicine.batches.push({
      batchNo: input.batchNo,
      expiryDate: input.expiryDate,
      quantity: input.quantity,
      purchaseCost: input.purchaseCost,
      receivedAt: new Date(),
    });
  }
  return new StockMovement({
    medicineId: medicine._id,
    batchNo: input.batchNo,
    change: input.quantity,
    reason,
    note: input.note,
    by: userRef(by),
  });
}

/**
 * Create a completed sale. Checks every line against non-expired stock,
 * deducts first-expiry-first-out, snapshots the current prices, writes the
 * stock movements and assigns the invoice number.
 *
 * Each batch is decremented with a conditional update ("only if at least N
 * are left"), so two sales at the same moment can never take the same units.
 * Inside a transaction a failure rolls everything back; without one, the
 * decrements already made are put back before the error is rethrown.
 */
async function createSale({ patientId, doctorId, items, by, at, session, cashReceived, paymentMethod, paymentRef }) {
  if (!Array.isArray(items) || items.length === 0) invalid("Add at least one medicine");

  const merged = new Map();
  for (const it of items) {
    const id = objectId(it?.medicineId, "Medicine");
    const qty = positiveInt(it?.quantity, "Quantity");
    merged.set(id, (merged.get(id) ?? 0) + qty);
  }

  let patient = null;
  if (patientId) {
    patient = await Patient.findById(objectId(patientId, "Patient")).session(session).lean();
    if (!patient) notFound("Patient");
  }

  let doctor = null;
  if (doctorId) {
    doctor = await User.findById(objectId(doctorId, "Doctor")).session(session).lean();
    if (!doctor || doctor.role !== "doctor") notFound("Doctor");
    if (!doctor.isActive) invalid(`${doctor.name}'s account is disabled`);
  }

  const meds = await Medicine.find({ _id: { $in: [...merged.keys()] } }).session(session).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));

  // Validate everything before touching anything.
  for (const [id, qty] of merged) {
    const m = byId.get(id);
    if (!m) notFound("Medicine");
    const { availableQty } = withStock(m);
    if (qty > availableQty)
      conflict(
        availableQty === 0
          ? `${m.name} is out of stock`
          : `Only ${availableQty} unit(s) of ${m.name} available, ${qty} requested`,
      );
  }

  const when = at ?? new Date();
  const invoiceNo = invoiceNoOf(await nextSeq("invoice", session));
  const sale = new Sale({
    invoiceNo,
    createdAt: when,
    patient: patient ? patientRef(patient) : null,
    soldBy: userRef(by),
    type: "counter",
    doctor: doctor ? userRef(doctor) : null,
  });

  const applied = []; // for undo without a transaction
  try {
    const lines = [];
    const movements = [];
    for (const [id, qty] of merged) {
      const m = byId.get(id);
      let remaining = qty;
      const used = [];
      const sellable = m.batches
        .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
        .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
      for (const b of sellable) {
        if (remaining === 0) break;
        const take = Math.min(b.quantity, remaining);
        const res = await Medicine.updateOne(
          { _id: m._id, batches: { $elemMatch: { _id: b._id, quantity: { $gte: take } } } },
          { $inc: { "batches.$.quantity": -take } },
          { session },
        );
        if (res.modifiedCount !== 1)
          conflict(`Stock of ${m.name} changed while saving. Please check the quantity and try again.`);
        applied.push({ medicineId: m._id, batchId: b._id, take });
        remaining -= take;
        used.push({ batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: take, purchaseCost: b.purchaseCost });
        movements.push({
          at: when,
          medicineId: m._id,
          batchNo: b.batchNo,
          change: -take,
          reason: "sale",
          refId: sale._id,
          refNo: invoiceNo,
          by: userRef(by),
        });
      }
      lines.push({
        medicineId: m._id,
        medicineName: m.name,
        company: m.company,
        formula: m.formula,
        strength: m.strength,
        dosageForm: m.dosageForm,
        quantity: qty,
        unitPrice: m.salePrice,
        lineTotal: round2(m.salePrice * qty),
        unitCost: round2(costOf(used) / qty),
        costTotal: round2(costOf(used)),
        batches: used,
      });
    }
    sale.items = lines;
    sale.grandTotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    sale.costTotal = round2(lines.reduce((s, l) => s + l.costTotal, 0));
    const method = str(paymentMethod) || "cash";
    if (!PAYMENT_METHODS.includes(method)) invalid("Choose cash, card, Easypaisa, JazzCash or bank transfer");
    if (method === "cash") {
      sale.payment = { method };
      if (cashReceived != null && cashReceived !== "") {
        const cash = Number(cashReceived);
        if (!Number.isFinite(cash) || cash < sale.grandTotal)
          invalid(`Cash received is less than the total (${sale.grandTotal.toFixed(2)})`);
        sale.payment = { method, cash: round2(cash), change: round2(cash - sale.grandTotal) };
      }
    } else {
      const reference = str(paymentRef);
      if (reference.length > 60) invalid("Transaction / reference no. can be at most 60 characters");
      sale.payment = { method, ...(reference ? { reference } : {}) };
    }
    await sale.save({ session });
    await StockMovement.insertMany(movements, { session });
    return sale;
  } catch (err) {
    if (!session) {
      for (const a of applied)
        await Medicine.updateOne(
          { _id: a.medicineId, "batches._id": a.batchId },
          { $inc: { "batches.$.quantity": a.take } },
        ).catch((e) => console.error("Could not restore stock after a failed sale", a, e));
      await StockMovement.deleteMany({ refId: sale._id }).catch(() => {});
      await Sale.deleteOne({ _id: sale._id }).catch(() => {});
    }
    throw err;
  }
}

module.exports = { withStock, forRole, addToBatch, createSale, patientRef, userRef, round2 };
