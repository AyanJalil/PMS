// Boxes (packs). Stock is always counted in units: a medicine with a pack size
// can also be sold, ordered and received by the box, which is packSize units.
const { invalid } = require("./http");

const round2 = (n) => Math.round(n * 100) / 100;
// Per-unit costs worked out from a box price keep 4 decimals, so a box of 30
// bought for 400 still costs 400 (13.3333 x 30), not 399.90.
const round4 = (n) => Math.round(n * 10000) / 10000;

const hasBox = (m) => (m?.packSize ?? 0) >= 2;

/** Sale price of one box: the admin's box price, else packSize x unit price. */
const boxPriceOf = (m) => (hasBox(m) ? (m.packPrice ?? round2(m.packSize * m.salePrice)) : null);

const blank = (v) => v === undefined || v === null || v === "";

/** packSize and packPrice from a medicine form. Blank pack size: units only. */
function readPack(body) {
  const size = blank(body.packSize) ? 0 : Number(body.packSize);
  if (!Number.isInteger(size) || size < 0 || size === 1 || size > 10000)
    invalid("Units per box must be a whole number from 2 to 10000 (leave it empty if not sold by the box)");
  if (size === 0) return { packSize: 0, packPrice: null };
  if (blank(body.packPrice)) return { packSize: size, packPrice: null };
  const price = Number(body.packPrice);
  if (!Number.isFinite(price) || price <= 0) invalid("Box sale price must be more than 0 (leave it empty to use units per box x unit price)");
  return { packSize: size, packPrice: round2(price) };
}

/**
 * "box" or "unit" from an input's unit field; "box" needs a pack size.
 * Returns how many units one of the given quantity is.
 */
function unitSize(unit, medicine, label) {
  const u = blank(unit) ? "unit" : String(unit);
  if (u === "unit") return 1;
  if (u !== "box") invalid(`${label}: unit must be box or unit`);
  if (!hasBox(medicine)) invalid(`${label} has no box size: set units per box on the medicine first`);
  return medicine.packSize;
}

/** "2 box + 5" style text for a number of units. */
function packText(units, packSize) {
  if (!(packSize >= 2)) return `${units}`;
  const boxes = Math.floor(units / packSize);
  const rest = units % packSize;
  return [boxes ? `${boxes} box` : "", rest ? `${rest}` : ""].filter(Boolean).join(" + ") || "0";
}

module.exports = { round2, round4, hasBox, boxPriceOf, readPack, unitSize, packText };
