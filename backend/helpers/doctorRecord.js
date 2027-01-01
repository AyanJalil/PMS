// Turning a doctor's sales into a medicine list (one row per medicine, total
// quantity). Used by the doctor record that purchase requests are made from.
const mongoose = require("mongoose");
const { endOfMonth, format, parseISO, subMonths } = require("date-fns");
const Medicine = require("../models/Medicine");
const { round2, withStock } = require("./stock");

/** Sales -> one row per medicine (summary) and one per sale line (lines).
 *  Never includes patient details; doctors also get no amounts or invoice ids. */
function summarizeSales(sales, { isDoctor }) {
  const lines = [];
  const byMedicine = new Map();
  for (const s of sales) {
    for (const l of s.items) {
      // Units the customer returned do not count.
      const quantity = l.quantity - (l.returnedQty ?? 0);
      if (quantity <= 0) continue;
      const lineTotal = round2(l.lineTotal - (l.returnedTotal ?? 0));
      const info = {
        medicineId: l.medicineId,
        medicineName: l.medicineName,
        company: l.company,
        formula: l.formula,
        strength: l.strength,
        dosageForm: l.dosageForm,
      };
      lines.push({
        createdAt: s.createdAt,
        invoiceNo: s.invoiceNo,
        ...(isDoctor ? {} : { saleId: s._id, doctor: s.doctor, lineTotal }),
        ...info,
        quantity,
      });
      const key = l.medicineId.toString();
      const row = byMedicine.get(key) ?? {
        ...info,
        quantity: 0,
        times: 0,
        lastSoldAt: s.createdAt,
        ...(isDoctor ? {} : { amount: 0 }),
      };
      row.quantity += quantity;
      row.times += 1;
      if (!isDoctor) row.amount = round2(row.amount + lineTotal);
      if (s.createdAt > row.lastSoldAt) row.lastSoldAt = s.createdAt;
      byMedicine.set(key, row);
    }
  }
  const summary = [...byMedicine.values()].sort((a, b) => b.quantity - a.quantity);
  return { lines, summary, totalUnits: summary.reduce((n, r) => n + r.quantity, 0) };
}

/** Adds current stock (availableQty, minStock) and the box size to summary rows, in place. */
async function attachStock(rows) {
  const ids = [...new Set(rows.map((r) => r.medicineId.toString()))].map((id) => new mongoose.Types.ObjectId(id));
  const meds = await Medicine.find({ _id: { $in: ids } }).lean();
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));
  for (const r of rows) {
    const m = byId.get(r.medicineId.toString());
    if (!m) continue;
    r.availableQty = withStock(m).availableQty;
    r.minStock = m.minStock;
    r.packSize = m.packSize ?? 0;
  }
  return rows;
}

const previousMonth = (now = new Date()) => format(subMonths(now, 1), "yyyy-MM");

const monthRange = (month) => {
  const first = parseISO(`${month}-01`);
  return { from: `${month}-01`, to: format(endOfMonth(first), "yyyy-MM-dd") };
};

module.exports = { summarizeSales, attachStock, previousMonth, monthRange };
