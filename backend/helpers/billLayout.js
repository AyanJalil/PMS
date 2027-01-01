// The layout of the printed bill (Bill Settings): rows from top to bottom, each
// one block or two small fields side by side, and the medicines table's
// column order. frontend/src/utils/billLayout.ts has the same rules and the
// editing; keep the two in step.

const BILL_FIELDS = ["logo", "shop", "invoiceNo", "date", "cashier", "time", "patient", "doctor", "items", "totals", "returns", "footer"];
const BILL_COLUMNS = ["sn", "item", "qty", "price", "amount"];
const WIDE_FIELDS = ["logo", "shop", "items", "totals", "returns", "footer"];
const REQUIRED_FIELDS = ["items", "totals"];
const REQUIRED_COLUMNS = ["item", "amount"];

const DEFAULT_BILL_LAYOUT = {
  rows: [["logo"], ["shop"], ["invoiceNo", "date"], ["cashier", "time"], ["patient"], ["doctor"], ["items"], ["totals"], ["returns"], ["footer"]],
  columns: ["sn", "item", "qty", "price", "amount"],
};

/**
 * A layout that follows the rules: unknown or repeated fields dropped, a wide
 * block alone in its row, at most two fields a row, and the required fields
 * and columns put back. Returns null when the input is not a layout at all.
 */
function normalizeLayout(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.rows)) return null;
  const seen = new Set();
  const rows = [];
  for (const raw of input.rows) {
    if (!Array.isArray(raw)) continue;
    const fields = raw.filter((f) => BILL_FIELDS.includes(f) && !seen.has(f));
    fields.forEach((f) => seen.add(f));
    for (const w of fields.filter((f) => WIDE_FIELDS.includes(f))) rows.push([w]);
    const small = fields.filter((f) => !WIDE_FIELDS.includes(f));
    for (let i = 0; i < small.length; i += 2) rows.push(small.slice(i, i + 2));
  }
  for (const f of REQUIRED_FIELDS) if (!seen.has(f)) rows.push([f]);
  const cols = Array.isArray(input.columns) ? input.columns : DEFAULT_BILL_LAYOUT.columns;
  const columns = [...new Set(cols.filter((c) => BILL_COLUMNS.includes(c)))];
  // A required column that went missing goes back in its default place.
  for (const c of REQUIRED_COLUMNS) {
    if (columns.includes(c)) continue;
    const next = BILL_COLUMNS.slice(BILL_COLUMNS.indexOf(c) + 1).find((x) => columns.includes(x));
    columns.splice(next ? columns.indexOf(next) : columns.length, 0, c);
  }
  return { rows, columns };
}

module.exports = { DEFAULT_BILL_LAYOUT, normalizeLayout };
