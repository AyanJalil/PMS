// The layout of the printed bill, set by the admin in Bill Settings: the bill
// is a list of rows from top to bottom. A row holds one block, or two small
// fields side by side (left and right, e.g. Bill No | Date). The medicines
// table has its own column order. Fields in no row are not printed.
// backend/helpers/billLayout.js checks the same rules: keep the two in step.

export type BillField =
  | 'logo'
  | 'shop'
  | 'invoiceNo'
  | 'date'
  | 'cashier'
  | 'time'
  | 'patient'
  | 'doctor'
  | 'items'
  | 'totals'
  | 'returns'
  | 'footer';
export type BillColumn = 'sn' | 'item' | 'qty' | 'price' | 'amount';

export interface BillLayout {
  rows: BillField[][];
  columns: BillColumn[];
}

export const BILL_FIELDS: BillField[] = [
  'logo', 'shop', 'invoiceNo', 'date', 'cashier', 'time', 'patient', 'doctor', 'items', 'totals', 'returns', 'footer',
];
export const BILL_COLUMNS: BillColumn[] = ['sn', 'item', 'qty', 'price', 'amount'];

/** Blocks that take a whole row; the other fields can share a row in twos. */
export const WIDE_FIELDS: BillField[] = ['logo', 'shop', 'items', 'totals', 'returns', 'footer'];
/** Always printed: a bill without its medicines or total is no bill. */
export const REQUIRED_FIELDS: BillField[] = ['items', 'totals'];
export const REQUIRED_COLUMNS: BillColumn[] = ['item', 'amount'];

export const FIELD_LABEL: Record<BillField, string> = {
  logo: 'Logo',
  shop: 'Shop name, address, phone',
  invoiceNo: 'Bill No',
  date: 'Date',
  cashier: 'Cashier',
  time: 'Time',
  patient: 'Patient',
  doctor: 'Doctor',
  items: 'Medicines table + subtotal',
  totals: 'Discount, grand total, payment',
  returns: 'Returns (when any)',
  footer: 'Thank-you lines',
};
export const COLUMN_LABEL: Record<BillColumn, string> = {
  sn: 'SN',
  item: 'Item',
  qty: 'Qty',
  price: 'Price',
  amount: 'Amt',
};

export const DEFAULT_BILL_LAYOUT: BillLayout = {
  rows: [['logo'], ['shop'], ['invoiceNo', 'date'], ['cashier', 'time'], ['patient'], ['doctor'], ['items'], ['totals'], ['returns'], ['footer']],
  columns: ['sn', 'item', 'qty', 'price', 'amount'],
};

export const isWide = (f: BillField) => WIDE_FIELDS.includes(f);

/**
 * A layout that follows the rules, from whatever was saved: unknown or
 * repeated fields dropped, a wide block alone in its row, at most two fields
 * a row, empty rows removed, and the required fields and columns put back.
 */
export function normalizeLayout(input?: Partial<BillLayout> | null): BillLayout {
  if (!input || !Array.isArray(input.rows)) return JSON.parse(JSON.stringify(DEFAULT_BILL_LAYOUT));
  const seen = new Set<BillField>();
  const rows: BillField[][] = [];
  for (const raw of input.rows) {
    if (!Array.isArray(raw)) continue;
    const fields = raw.filter((f): f is BillField => BILL_FIELDS.includes(f as BillField) && !seen.has(f as BillField));
    fields.forEach((f) => seen.add(f));
    const wide = fields.filter(isWide);
    const small = fields.filter((f) => !isWide(f));
    for (const w of wide) rows.push([w]);
    for (let i = 0; i < small.length; i += 2) rows.push(small.slice(i, i + 2));
  }
  for (const f of REQUIRED_FIELDS) if (!seen.has(f)) rows.push([f]);
  const cols = Array.isArray(input.columns) ? input.columns : DEFAULT_BILL_LAYOUT.columns;
  const columns = [...new Set(cols.filter((c): c is BillColumn => BILL_COLUMNS.includes(c as BillColumn)))];
  // A required column that went missing goes back in its default place.
  for (const c of REQUIRED_COLUMNS) {
    if (columns.includes(c)) continue;
    const next = BILL_COLUMNS.slice(BILL_COLUMNS.indexOf(c) + 1).find((x) => columns.includes(x));
    columns.splice(next ? columns.indexOf(next) : columns.length, 0, c);
  }
  return { rows, columns };
}

export const hiddenFields = (l: BillLayout) => BILL_FIELDS.filter((f) => !l.rows.some((r) => r.includes(f)));

// ---- editing (each returns a new, normalized layout) ------------------------

const without = (rows: BillField[][], f: BillField) => rows.map((r) => r.filter((x) => x !== f));
const clean = (rows: BillField[][], columns: BillColumn[]) => normalizeLayout({ rows: rows.filter((r) => r.length), columns });

/** Move row `from` so it lands before row `to` (to = rows.length: the end). */
export function moveRow(l: BillLayout, from: number, to: number): BillLayout {
  const rows = [...l.rows];
  const [r] = rows.splice(from, 1);
  rows.splice(to > from ? to - 1 : to, 0, r);
  return clean(rows, l.columns);
}

/** Put a field in a row of its own before row `index` (shown or hidden before). */
export function fieldToGap(l: BillLayout, f: BillField, index: number): BillLayout {
  // Insert the new row first, then take the field out of every other row.
  const NEW = [] as BillField[];
  const rows = [...l.rows];
  rows.splice(index, 0, NEW);
  return clean(rows.map((r) => (r === NEW ? [f] : r.filter((x) => x !== f))), l.columns);
}

/** Put a small field next to the single small field in row `index`. */
export function fieldJoinRow(l: BillLayout, f: BillField, index: number, side: 'left' | 'right' = 'right'): BillLayout {
  const row = l.rows[index];
  if (isWide(f) || !row || row.length !== 1 || isWide(row[0]) || row[0] === f) return l;
  const other = row[0];
  const rows = without(l.rows, f).map((r) => (r.length === 1 && r[0] === other ? (side === 'left' ? [f, other] : [other, f]) : r));
  return clean(rows, l.columns);
}

/** Swap two fields, wherever they are (a wide block only swaps into a row of its own). */
export function swapFields(l: BillLayout, a: BillField, b: BillField): BillLayout {
  if (a === b) return l;
  const rowOf = (f: BillField) => l.rows.find((r) => r.includes(f));
  const ra = rowOf(a);
  const rb = rowOf(b);
  if (!ra || !rb) return l;
  if ((isWide(a) && rb.length > 1) || (isWide(b) && ra.length > 1)) return l;
  const rows = l.rows.map((r) => r.map((x) => (x === a ? b : x === b ? a : x)));
  return clean(rows, l.columns);
}

/** Swap the left and right field of a row. */
export const flipRow = (l: BillLayout, index: number): BillLayout =>
  clean(l.rows.map((r, i) => (i === index ? [...r].reverse() : r)), l.columns);

/** Take a field off the bill (required ones stay). */
export const hideField = (l: BillLayout, f: BillField): BillLayout =>
  REQUIRED_FIELDS.includes(f) ? l : clean(without(l.rows, f), l.columns);

/** Move column `from` before column `to` in the medicines table. */
export function moveColumn(l: BillLayout, from: BillColumn, to: BillColumn | null): BillLayout {
  const cols = l.columns.filter((c) => c !== from);
  const at = to ? cols.indexOf(to) : cols.length;
  cols.splice(at < 0 ? cols.length : at, 0, from);
  return { rows: l.rows, columns: cols };
}

/** Show or hide a column (Item and Amt always stay). */
export function toggleColumn(l: BillLayout, c: BillColumn): BillLayout {
  if (REQUIRED_COLUMNS.includes(c)) return l;
  if (l.columns.includes(c)) return { rows: l.rows, columns: l.columns.filter((x) => x !== c) };
  // Back in its default place among the shown columns.
  const order = BILL_COLUMNS.filter((x) => x === c || l.columns.includes(x));
  const cols = [...l.columns];
  const next = order[order.indexOf(c) + 1];
  cols.splice(next ? cols.indexOf(next) : cols.length, 0, c);
  return { rows: l.rows, columns: cols };
}
