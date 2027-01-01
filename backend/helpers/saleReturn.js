// Customer returns against an invoice. The units go back into the batches they
// were sold from, the refund is the price charged on the invoice, and the sale
// keeps running totals so reports can count it net of returns.
const Medicine = require("../models/Medicine");
const Sale = require("../models/Sale");
const StockMovement = require("../models/StockMovement");
const { nextSeq, returnNoOf } = require("./counters");
const { conflict, invalid, notFound } = require("./http");
const { objectId, str } = require("./validate");
const { paidShare } = require("./discount");

const round2 = (n) => Math.round(n * 100) / 100;
const userRef = (u) => ({ _id: u._id ?? u.id, name: u.name });

/** Units of a sale line that can still be returned. */
const returnable = (l) => l.quantity - (l.returnedQty ?? 0);
/** Whole boxes of a line not returned yet, and the loose units beside them. */
const boxesLeft = (l) => (l.boxes ?? 0) - (l.returnedBoxes ?? 0);
const looseLeft = (l) => returnable(l) - boxesLeft(l) * (l.packSize ?? 0);

const wholeOrZero = (v, label) => {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) invalid(`${label} must be a whole number`);
  return n;
};

/**
 * Which batches the returned units go back to: the latest-expiry batch the
 * line used first (the reverse of how the sale took them). Lines saved
 * without batch details go back to the medicine's latest-expiry batch.
 */
function splitOverBatches(line, qty, medicine) {
  const out = [];
  let left = qty;
  const used = [...(line.batches ?? [])].sort((a, b) => b.expiryDate.localeCompare(a.expiryDate));
  for (const b of used) {
    if (left === 0) break;
    const room = b.quantity - (b.returned ?? 0);
    const take = Math.min(room, left);
    if (take <= 0) continue;
    out.push({ batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: take, purchaseCost: b.purchaseCost });
    left -= take;
  }
  if (left > 0) {
    const latest = [...medicine.batches].sort((a, b) => b.expiryDate.localeCompare(a.expiryDate))[0];
    if (!latest) conflict(`${line.medicineName} has no batch to return the units to`);
    out.push({ batchNo: latest.batchNo, expiryDate: latest.expiryDate, quantity: left, purchaseCost: latest.purchaseCost });
  }
  return out;
}

/**
 * Record a return. items: [{ medicineId, quantity }]. Checks each quantity
 * against what is left to return on the invoice, puts the stock back, writes
 * the stock movements and the return on the sale. Returns the updated sale.
 *
 * The sale is updated only if no other return was saved since it was read, so
 * two returns at the same moment cannot give back more than was sold. Without
 * a transaction, a failure undoes the steps already made.
 */
async function createReturn({ saleId, items, reason, by, at, session }) {
  const id = objectId(saleId, "Invoice");
  if (!Array.isArray(items) || items.length === 0) invalid("Choose at least one medicine to return");

  const sale = await Sale.findById(id).session(session).lean();
  if (!sale) notFound("Invoice");

  // quantity: loose units; boxes: whole boxes, on a line sold by the box.
  const asked = new Map();
  for (const it of items) {
    const mid = objectId(it?.medicineId, "Medicine");
    const loose = wholeOrZero(it?.quantity, "Return quantity");
    const boxes = wholeOrZero(it?.boxes, "Boxes returned");
    if (loose + boxes === 0) invalid("Return quantity must be a whole number greater than 0");
    const prev = asked.get(mid) ?? { loose: 0, boxes: 0 };
    asked.set(mid, { loose: prev.loose + loose, boxes: prev.boxes + boxes });
  }
  const wanted = new Map(); // medicineId -> { qty (units), boxes }
  for (const [mid, a] of asked) {
    const line = sale.items.find((l) => l.medicineId.toString() === mid);
    if (!line) invalid("That medicine is not on this invoice");
    const left = returnable(line);
    if (left === 0) conflict(`${line.medicineName} was already returned in full`);
    if (a.boxes > boxesLeft(line))
      conflict(
        boxesLeft(line) === 0
          ? `${line.medicineName} was not sold by the box, or its boxes were already returned`
          : `Only ${boxesLeft(line)} box(es) of ${line.medicineName} can be returned`,
      );
    const qty = a.boxes * (line.packSize ?? 0) + a.loose;
    if (line.boxes && a.loose > looseLeft(line))
      conflict(
        `Only ${looseLeft(line)} loose unit(s) of ${line.medicineName} can be returned; the rest was sold as whole boxes`,
      );
    if (qty > left) conflict(`Only ${left} unit(s) of ${line.medicineName} can be returned`);
    wanted.set(mid, { qty, boxes: a.boxes, loose: a.loose });
  }

  const meds = await Medicine.find({ _id: { $in: [...wanted.keys()] } }).session(session).lean();
  const medById = new Map(meds.map((m) => [m._id.toString(), m]));

  const when = at ?? new Date();
  const returnNo = returnNoOf(await nextSeq("return", session));
  const retItems = [];
  const newItems = sale.items.map((l) => {
    const want = wanted.get(l.medicineId.toString());
    if (!want) return l;
    const qty = want.qty;
    const medicine = medById.get(l.medicineId.toString());
    if (!medicine) notFound("Medicine");
    const parts = splitOverBatches(l, qty, medicine);
    const cost = round2(
      parts.reduce((s, p) => s + p.quantity * (p.purchaseCost ?? l.unitCost ?? medicine.purchaseCost ?? 0), 0),
    );
    // A whole-line return refunds exactly what is left of the line total.
    // Otherwise boxes at the box price, loose units at the unit price, less
    // the line's share of a bill discount.
    const left = round2(l.lineTotal - (l.returnedTotal ?? 0));
    const amount =
      qty === returnable(l)
        ? left
        : Math.min(left, round2((want.boxes * (l.boxPrice ?? 0) + want.loose * l.unitPrice) * paidShare(l)));
    retItems.push({
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      strength: l.strength,
      quantity: qty,
      ...(want.boxes ? { boxes: want.boxes } : {}),
      unitPrice: l.unitPrice,
      amount,
      cost,
      batches: parts.map(({ batchNo, expiryDate, quantity }) => ({ batchNo, expiryDate, quantity })),
    });
    const batches = (l.batches ?? []).map((b) => {
      const back = parts.find((p) => p.batchNo === b.batchNo)?.quantity ?? 0;
      return back ? { ...b, returned: (b.returned ?? 0) + back } : b;
    });
    return {
      ...l,
      batches,
      returnedQty: (l.returnedQty ?? 0) + qty,
      ...(l.boxes ? { returnedBoxes: (l.returnedBoxes ?? 0) + want.boxes } : {}),
      returnedTotal: round2((l.returnedTotal ?? 0) + amount),
      returnedCost: round2((l.returnedCost ?? 0) + cost),
    };
  });

  const refund = round2(retItems.reduce((s, r) => s + r.amount, 0));
  const cost = round2(retItems.reduce((s, r) => s + r.cost, 0));
  const ret = { returnNo, at: when, by: userRef(by), reason: str(reason) || undefined, items: retItems, refund, cost };

  const seen = sale.returns?.length ?? 0;
  const upd = await Sale.updateOne(
    seen === 0
      ? { _id: sale._id, $or: [{ returns: { $exists: false } }, { returns: { $size: 0 } }] }
      : { _id: sale._id, returns: { $size: seen } },
    {
      $set: {
        items: newItems,
        returnedTotal: round2((sale.returnedTotal ?? 0) + refund),
        returnedCost: round2((sale.returnedCost ?? 0) + cost),
      },
      $push: { returns: ret },
    },
    { session },
  );
  if (upd.modifiedCount !== 1) conflict("Another return was just saved for this invoice. Please open it again.");

  const applied = []; // for undo without a transaction
  try {
    const movements = [];
    for (const r of retItems) {
      const medicine = medById.get(r.medicineId.toString());
      for (const p of r.batches) {
        const inc = await Medicine.updateOne(
          { _id: r.medicineId, "batches.batchNo": p.batchNo },
          { $inc: { "batches.$.quantity": p.quantity } },
          { session },
        );
        if (inc.matchedCount !== 1) {
          // The batch is no longer on the medicine: put it back.
          const line = sale.items.find((l) => l.medicineId.toString() === r.medicineId.toString());
          const purchaseCost =
            line?.batches?.find((b) => b.batchNo === p.batchNo)?.purchaseCost ?? medicine.purchaseCost ?? 0;
          await Medicine.updateOne(
            { _id: r.medicineId },
            { $push: { batches: { ...p, purchaseCost, receivedAt: when } } },
            { session },
          );
        }
        applied.push({ medicineId: r.medicineId, batchNo: p.batchNo, quantity: p.quantity });
        movements.push({
          at: when,
          medicineId: r.medicineId,
          batchNo: p.batchNo,
          change: p.quantity,
          reason: "return",
          refId: sale._id,
          refNo: returnNo,
          note: `Returned from ${sale.invoiceNo}`,
          by: userRef(by),
        });
      }
    }
    await StockMovement.insertMany(movements, { session });
  } catch (err) {
    if (!session) {
      for (const a of applied)
        await Medicine.updateOne(
          { _id: a.medicineId, "batches.batchNo": a.batchNo },
          { $inc: { "batches.$.quantity": -a.quantity } },
        ).catch((e) => console.error("Could not undo a returned batch", a, e));
      await StockMovement.deleteMany({ refNo: returnNo }).catch(() => {});
      await Sale.updateOne(
        { _id: sale._id },
        {
          $set: { items: sale.items, returnedTotal: sale.returnedTotal ?? 0, returnedCost: sale.returnedCost ?? 0 },
          $pull: { returns: { returnNo } },
        },
      ).catch((e) => console.error("Could not undo a return on the sale", returnNo, e));
    }
    throw err;
  }

  return Sale.findById(sale._id).session(session).lean();
}

module.exports = { createReturn, returnable };
