// A discount on the whole bill, as a percentage or an amount in Rs. It may not
// be more than the limit set in Bill Settings (maxDiscountPercent, 10% unless
// changed). The amount is spread over the lines by their totals, so each line's
// lineTotal is what the customer paid for it: profit, the medicine sales
// report, doctor records and refunds all stay right without knowing about it.
const Setting = require("../models/Setting");
const { invalid } = require("./http");

const DEFAULT_MAX_DISCOUNT = 10;
const round2 = (n) => Math.round(n * 100) / 100;

/** The highest discount allowed, as a percentage of the bill. */
async function maxDiscountPercent(session) {
  const doc = await Setting.findById("receipt").session(session).lean();
  const v = doc?.value?.maxDiscountPercent;
  return Number.isFinite(v) ? v : DEFAULT_MAX_DISCOUNT;
}

const given = (v) => v !== undefined && v !== null && v !== "";

/**
 * The discount in Rs for a bill of subTotal: discountPercent wins when both
 * are given. Rejects a negative value or one above the limit.
 */
function readDiscount({ discount, discountPercent }, subTotal, maxPercent) {
  if (given(discountPercent)) {
    const pct = Number(discountPercent);
    if (!Number.isFinite(pct) || pct < 0) invalid("Discount must be 0 or more");
    if (pct > maxPercent) invalid(`Discount can be at most ${maxPercent}% of the bill`);
    return { amount: round2((subTotal * pct) / 100), percent: round2(pct) };
  }
  if (!given(discount)) return { amount: 0 };
  const amount = Number(discount);
  if (!Number.isFinite(amount) || amount < 0) invalid("Discount must be 0 or more");
  const max = round2((subTotal * maxPercent) / 100);
  if (round2(amount) > max)
    invalid(`Discount can be at most ${maxPercent}% of the bill (Rs ${max.toFixed(2)})`);
  return { amount: round2(amount) };
}

/**
 * Spread `amount` over the lines by their totals. Each line keeps its full
 * price as grossTotal, its share as discount, and lineTotal becomes the rest.
 * Rounding cents go to the largest line, so the shares add up exactly.
 */
function spreadDiscount(lines, amount) {
  if (!(amount > 0)) return lines;
  const subTotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  let largest = 0;
  lines.forEach((l, i) => {
    if (l.lineTotal > lines[largest].lineTotal) largest = i;
  });
  const shares = lines.map((l) => round2((amount * l.lineTotal) / subTotal));
  shares[largest] = round2(shares[largest] + amount - shares.reduce((s, x) => s + x, 0));
  return lines.map((l, i) => ({
    ...l,
    grossTotal: l.lineTotal,
    discount: shares[i],
    lineTotal: round2(l.lineTotal - shares[i]),
  }));
}

/** The part of a line's full price the customer pays after the discount. */
const paidShare = (line) => (line.grossTotal ? line.lineTotal / line.grossTotal : 1);

module.exports = { DEFAULT_MAX_DISCOUNT, maxDiscountPercent, readDiscount, spreadDiscount, paidShare };
