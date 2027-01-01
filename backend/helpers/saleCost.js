// Cost, profit and margin for sales shown to pharmacy staff.
//
// Sales record the purchase cost of the batches they used. Sales made before
// that have none: their cost is estimated from the same batch's current cost,
// or the medicine's purchase cost, and marked costEstimated.
const Medicine = require("../models/Medicine");

const round2 = (n) => Math.round(n * 100) / 100;
// Margin is profit as a percentage of the sale price.
const marginOf = (profit, total) => (total > 0 ? Math.round((profit / total) * 1000) / 10 : 0);

async function withProfit(sales) {
  const list = Array.isArray(sales) ? sales : [sales];
  const missing = new Set();
  for (const s of list) for (const l of s.items) if (l.costTotal == null) missing.add(l.medicineId.toString());
  const meds = missing.size
    ? await Medicine.find({ _id: { $in: [...missing] } }, { purchaseCost: 1, batches: 1 }).lean()
    : [];
  const byId = new Map(meds.map((m) => [m._id.toString(), m]));

  const out = list.map((s) => {
    let estimated = false;
    const items = s.items.map((l) => {
      let costTotal = l.costTotal;
      if (costTotal == null) {
        estimated = true;
        const m = byId.get(l.medicineId.toString());
        const costFor = (batchNo) =>
          m?.batches.find((b) => b.batchNo === batchNo)?.purchaseCost ?? m?.purchaseCost ?? 0;
        costTotal = l.batches?.length
          ? l.batches.reduce((x, b) => x + b.quantity * costFor(b.batchNo), 0)
          : l.quantity * (m?.purchaseCost ?? 0);
        costTotal = round2(costTotal);
      }
      // Profit counts only what the customer kept: returns are taken off.
      const netTotal = round2(l.lineTotal - (l.returnedTotal ?? 0));
      const returnedCost = l.returnedCost ?? 0;
      const profit = round2(netTotal - (costTotal - returnedCost));
      return {
        ...l,
        unitCost: l.unitCost ?? round2(costTotal / l.quantity),
        costTotal,
        returnedQty: l.returnedQty ?? 0,
        returnedTotal: l.returnedTotal ?? 0,
        returnedCost,
        profit,
        margin: marginOf(profit, netTotal),
      };
    });
    const costTotal = round2(items.reduce((x, l) => x + l.costTotal, 0));
    const returnedTotal = s.returnedTotal ?? 0;
    const returnedCost = s.returnedCost ?? 0;
    const netTotal = round2(s.grandTotal - returnedTotal);
    const profit = round2(netTotal - (costTotal - returnedCost));
    return {
      ...s,
      items,
      costTotal,
      returns: s.returns ?? [],
      returnedTotal,
      returnedCost,
      netTotal,
      profit,
      margin: marginOf(profit, netTotal),
      costEstimated: estimated,
    };
  });
  return Array.isArray(sales) ? out : out[0];
}

// A sale as a pharmacist sees it: what was sold and paid, not what the
// medicines cost the pharmacy or the profit on them (the admin's).
function forCashier(sale) {
  if (Array.isArray(sale)) return sale.map(forCashier);
  const s = typeof sale?.toObject === "function" ? sale.toObject() : sale;
  if (!s) return s;
  const { costTotal, returnedCost, profit, margin, costEstimated, ...rest } = s;
  return {
    ...rest,
    items: (s.items ?? []).map(({ unitCost, costTotal: c, returnedCost: rc, profit: p, margin: m, batches, ...l }) => ({
      ...l,
      ...(batches ? { batches: batches.map(({ purchaseCost, ...b }) => b) } : {}),
    })),
    returns: (s.returns ?? []).map(({ cost, items, ...r }) => ({ ...r, items: (items ?? []).map(({ cost: ic, ...i }) => i) })),
  };
}

module.exports = { withProfit, marginOf, forCashier };

/**
 * One row per medicine over the given sales (already through withProfit):
 * units sold, what they cost, what they sold for, profit and margin. Returned
 * units are taken off; a line returned in full is left out.
 */
function byMedicine(sales) {
  const rows = new Map();
  let estimated = false;
  for (const s of sales) {
    if (s.costEstimated) estimated = true;
    for (const l of s.items) {
      const qty = l.quantity - (l.returnedQty ?? 0);
      if (qty <= 0) continue;
      const id = l.medicineId.toString();
      const r =
        rows.get(id) ??
        rows
          .set(id, {
            medicineId: l.medicineId,
            medicineName: l.medicineName,
            company: l.company,
            formula: l.formula,
            strength: l.strength,
            dosageForm: l.dosageForm,
            quantity: 0,
            costTotal: 0,
            saleTotal: 0,
            sales: 0,
          })
          .get(id);
      r.quantity += qty;
      r.costTotal += l.costTotal - (l.returnedCost ?? 0);
      r.saleTotal += l.lineTotal - (l.returnedTotal ?? 0);
      r.sales += 1;
    }
  }
  const list = [...rows.values()]
    .map((r) => {
      const costTotal = round2(r.costTotal);
      const saleTotal = round2(r.saleTotal);
      const profit = round2(saleTotal - costTotal);
      return {
        ...r,
        costTotal,
        saleTotal,
        profit,
        margin: marginOf(profit, saleTotal),
        unitCost: round2(costTotal / r.quantity),
        unitPrice: round2(saleTotal / r.quantity),
      };
    })
    .sort((a, b) => b.saleTotal - a.saleTotal || a.medicineName.localeCompare(b.medicineName));
  return { rows: list, costEstimated: estimated };
}

/** Totals over byMedicine rows. */
function totalsOf(rows) {
  const sum = (k) => round2(rows.reduce((x, r) => x + r[k], 0));
  const saleTotal = sum("saleTotal");
  const profit = sum("profit");
  return {
    quantity: rows.reduce((x, r) => x + r.quantity, 0),
    costTotal: sum("costTotal"),
    saleTotal,
    profit,
    margin: marginOf(profit, saleTotal),
  };
}

module.exports.byMedicine = byMedicine;
module.exports.totalsOf = totalsOf;
