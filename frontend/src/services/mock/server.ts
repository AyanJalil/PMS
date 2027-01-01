// Mock implementation of the pharmacy REST API.
//
// It answers the same URLs, payloads and { success, message, data } envelope
// the real backend must provide, and enforces the SRS business rules, so the
// frontend can be built and tested end to end before the backend exists.
// Read this file as the API contract when building the backend.
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import {
  DB,
  LAST_MONTH_ACTIVITY,
  MedicineRecord,
  SEED_ACTIVITY,
  atTime,
  lastMonthAt,
  readDB,
  saveDB,
  seedDB,
  uid,
} from './db';
import { DOSAGE_FORMS, NEAR_EXPIRY_DAYS, PAYMENT_METHODS, RECEIPT_DEFAULTS, methodOf } from '../../constants';
import { DEFAULT_BILL_LAYOUT, normalizeLayout } from '../../utils/billLayout';
import type {
  Bill,
  DashboardRejected,
  RejectedLine,
  Counter,
  PurchaseRequest,
  ExpiryAlert,
  Medicine,
  Sale,
  MedicineSalesReport,
  MedicineSalesRow,
  DrawerSession,
  DrawerSummary,
  SaleLine,
  Shift,
  SaleReturn,
  ReceiptSettings,
  PaymentMethod,
  UserRole,
  PurchaseRequestSource,
} from '../../types';

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

type Actor = { id: string; name: string; role: UserRole };

interface Ctx {
  db: DB;
  user: Actor;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
}

const LATENCY_MS = 250;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const today = () => format(new Date(), 'yyyy-MM-dd');
const localDay = (iso: string) => format(parseISO(iso), 'yyyy-MM-dd');
const daysBetween = (from: string, to: string) =>
  Math.round(
    (parseISO(to).getTime() - parseISO(from).getTime()) / 86_400_000,
  );

// A batch can be sold up to and including its expiry date.
const isExpired = (expiryDate: string) => expiryDate < today();

const round2 = (n: number) => Math.round(n * 100) / 100;

const pad = (n: number, len = 4) => String(n).padStart(len, '0');

// Boxes: stock is counted in units; a medicine with a box size (2+) can also be
// sold, ordered and received by the box. Per-unit costs from a box price keep 4 decimals.
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const hasPack = (m?: { packSize?: number | null } | null) => (m?.packSize ?? 0) >= 2;
const boxPriceOf = (m: { packSize?: number | null; packPrice?: number | null; salePrice: number }) =>
  hasPack(m) ? (m.packPrice ?? round2(m.packSize! * m.salePrice)) : null;
const blankV = (v: unknown) => v === undefined || v === null || v === '';
const readPack = (body: any) => {
  const size = blankV(body.packSize) ? 0 : Number(body.packSize);
  if (!Number.isInteger(size) || size < 0 || size === 1 || size > 10000)
    throw new ApiError(422, 'Units per box must be a whole number from 2 to 10000 (leave it empty if not sold by the box)');
  if (size === 0) return { packSize: 0, packPrice: null as number | null };
  if (blankV(body.packPrice)) return { packSize: size, packPrice: null as number | null };
  const price = Number(body.packPrice);
  if (!Number.isFinite(price) || price <= 0)
    throw new ApiError(422, 'Box sale price must be more than 0 (leave it empty to use units per box x unit price)');
  return { packSize: size, packPrice: round2(price) as number | null };
};
const unitSize = (unit: unknown, m: { packSize?: number | null }, label: string) => {
  const u = blankV(unit) ? 'unit' : String(unit);
  if (u === 'unit') return 1;
  if (u !== 'box') throw new ApiError(422, `${label}: unit must be box or unit`);
  if (!hasPack(m)) throw new ApiError(422, `${label} has no box size: set units per box on the medicine first`);
  return m.packSize!;
};
const packTextOf = (units: number, size: number) => {
  const b = Math.floor(units / size);
  const r = units % size;
  return [b ? `${b} box` : '', r ? `${r}` : ''].filter(Boolean).join(' + ') || '0';
};
const wholeOrZero = (v: unknown, label: string) => {
  if (blankV(v)) return 0;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new ApiError(422, `${label} must be a whole number`);
  return n;
};

const withStock = (m: MedicineRecord): Medicine => {
  const t = today();
  let availableQty = 0;
  let expiredQty = 0;
  let nearExpiryQty = 0;
  let nearestExpiry: string | null = null;
  for (const b of m.batches) {
    if (b.quantity <= 0) continue;
    if (isExpired(b.expiryDate)) {
      expiredQty += b.quantity;
      continue;
    }
    availableQty += b.quantity;
    if (daysBetween(t, b.expiryDate) <= NEAR_EXPIRY_DAYS) nearExpiryQty += b.quantity;
    if (!nearestExpiry || b.expiryDate < nearestExpiry) nearestExpiry = b.expiryDate;
  }
  return {
    ...m,
    availableQty,
    expiredQty,
    nearExpiryQty,
    nearestExpiry,
    isLowStock: availableQty <= m.minStock,
    packSize: m.packSize ?? 0,
    packPrice: m.packPrice ?? null,
    boxPrice: boxPriceOf(m),
  };
};

// Doctors see what they need to prescribe, not the pharmacy's costs.
const forRole = (m: Medicine, role: UserRole): Medicine =>
  role !== 'doctor'
    ? m
    : {
        ...m,
        purchaseCost: 0,
        priceHistory: [],
        batches: m.batches
          .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
          .map((b) => ({ ...b, purchaseCost: 0 })),
      };

const findMedicine = (db: DB, id: string) => {
  const m = db.medicines.find((x) => x.id === id);
  if (!m) throw new ApiError(404, 'Medicine not found');
  return m;
};

const findPatient = (db: DB, id: string) => {
  const p = db.patients.find((x) => x.id === id);
  if (!p) throw new ApiError(404, 'Patient not found');
  return p;
};

const patientRef = (p: DB['patients'][number]) => ({
  id: p.id,
  name: p.name,
  phone: p.phone,
  identifier: p.identifier,
});

const matches = (q: string, ...fields: (string | undefined)[]) => {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => f?.toLowerCase().includes(needle));
};

const positiveInt = (v: any, label: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0)
    throw new ApiError(422, `${label} must be a whole number greater than 0`);
  return n;
};

const nonNegative = (v: any, label: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0)
    throw new ApiError(422, `${label} must be 0 or more`);
  return round2(n);
};

const required = (v: any, label: string) => {
  const s = typeof v === 'string' ? v.trim() : v;
  if (s === undefined || s === null || s === '')
    throw new ApiError(422, `${label} is required`);
  return s;
};

const validDate = (v: any, label: string) => {
  const s = required(v, label);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(parseISO(s).getTime()))
    throw new ApiError(422, `${label} is not a valid date`);
  return s as string;
};

// Same clientRequestId twice -> return what the first call created.
const alreadyProcessed = (db: DB, clientRequestId: any) =>
  clientRequestId ? db.processed[clientRequestId] : undefined;

const markProcessed = (db: DB, clientRequestId: any, id: string) => {
  if (clientRequestId) db.processed[clientRequestId] = id;
};

// ---------------------------------------------------------------------------
// Stock: the only two places that change quantities
// ---------------------------------------------------------------------------

const receiveStock = (
  db: DB,
  m: MedicineRecord,
  input: { batchNo: string; expiryDate: string; quantity: number; purchaseCost: number; note?: string },
  by: { id: string; name: string },
  reason: 'opening' | 'receipt',
) => {
  const at = new Date().toISOString();
  const existing = m.batches.find(
    (b) => b.batchNo.toLowerCase() === input.batchNo.toLowerCase(),
  );
  if (existing) {
    if (existing.expiryDate !== input.expiryDate)
      throw new ApiError(
        422,
        `Batch ${existing.batchNo} already exists with expiry ${existing.expiryDate}. Use a different batch number.`,
      );
    existing.quantity += input.quantity;
    existing.purchaseCost = input.purchaseCost;
  } else {
    m.batches.push({
      id: uid('b'),
      batchNo: input.batchNo,
      expiryDate: input.expiryDate,
      quantity: input.quantity,
      purchaseCost: input.purchaseCost,
      receivedAt: at,
    });
  }
  m.updatedAt = at;
  db.movements.push({
    id: uid('mv'),
    at,
    medicineId: m.id,
    batchNo: input.batchNo,
    change: input.quantity,
    reason,
    note: input.note,
    by,
  });
};

/**
 * Creates a completed sale: checks every line against non-expired stock,
 * deducts first-expiry-first-out, snapshots the current prices, writes the
 * stock movements and assigns the invoice number. Throws before changing
 * anything if any line is short.
 */
const costOf = (used: SaleLine['batches']) => used.reduce((s, u) => s + u.quantity * (u.purchaseCost ?? 0), 0);
const marginOf = (profit: number, total: number) => (total > 0 ? Math.round((profit / total) * 1000) / 10 : 0);

// Cost, profit and margin for staff. Sales made before costs were recorded
// get the same batch's current cost (or the medicine's) and costEstimated.
const withProfit = (db: DB, s: Sale): Sale => {
  let estimated = false;
  const items = s.items.map((l) => {
    let costTotal = l.costTotal;
    if (costTotal == null) {
      estimated = true;
      const m = db.medicines.find((x) => x.id === l.medicineId);
      const costFor = (no: string) => m?.batches.find((b) => b.batchNo === no)?.purchaseCost ?? m?.purchaseCost ?? 0;
      costTotal = round2(
        l.batches.length ? l.batches.reduce((x, b) => x + b.quantity * costFor(b.batchNo), 0) : l.quantity * (m?.purchaseCost ?? 0),
      );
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
};

// A customer return against an invoice: units go back into the batches they
// were sold from (latest expiry first), the refund is the invoice price.
const createReturn = (db: DB, saleId: string, body: any, by: Actor) => {
  const sale = db.sales.find((s) => s.id === saleId);
  if (!sale) throw new ApiError(404, 'Invoice not found');
  if (!Array.isArray(body.items) || body.items.length === 0)
    throw new ApiError(422, 'Choose at least one medicine to return');
  // quantity: loose units; boxes: whole boxes, on a line sold by the box.
  const asked = new Map<string, { loose: number; boxes: number }>();
  for (const it of body.items) {
    const loose = wholeOrZero(it?.quantity, 'Return quantity');
    const boxes = wholeOrZero(it?.boxes, 'Boxes returned');
    if (loose + boxes === 0) throw new ApiError(422, 'Return quantity must be a whole number greater than 0');
    const p = asked.get(it.medicineId) ?? { loose: 0, boxes: 0 };
    asked.set(it.medicineId, { loose: p.loose + loose, boxes: p.boxes + boxes });
  }
  const left = (l: SaleLine) => l.quantity - (l.returnedQty ?? 0);
  const boxesLeft = (l: SaleLine) => (l.boxes ?? 0) - (l.returnedBoxes ?? 0);
  const looseLeft = (l: SaleLine) => left(l) - boxesLeft(l) * (l.packSize ?? 0);
  const wanted = new Map<string, { qty: number; boxes: number; loose: number }>();
  for (const [id, a] of asked) {
    const l = sale.items.find((x) => x.medicineId === id);
    if (!l) throw new ApiError(422, 'That medicine is not on this invoice');
    if (left(l) === 0) throw new ApiError(409, `${l.medicineName} was already returned in full`);
    if (a.boxes > boxesLeft(l))
      throw new ApiError(
        409,
        boxesLeft(l) === 0
          ? `${l.medicineName} was not sold by the box, or its boxes were already returned`
          : `Only ${boxesLeft(l)} box(es) of ${l.medicineName} can be returned`,
      );
    const qty = a.boxes * (l.packSize ?? 0) + a.loose;
    if (l.boxes && a.loose > looseLeft(l))
      throw new ApiError(409, `Only ${looseLeft(l)} loose unit(s) of ${l.medicineName} can be returned; the rest was sold as whole boxes`);
    if (qty > left(l)) throw new ApiError(409, `Only ${left(l)} unit(s) of ${l.medicineName} can be returned`);
    wanted.set(id, { qty, boxes: a.boxes, loose: a.loose });
  }
  const at = new Date().toISOString();
  db.counters.return = (db.counters.return ?? 0) + 1;
  const returnNo = `RET-${pad(db.counters.return)}`;
  const items: SaleReturn['items'] = [];
  for (const l of sale.items) {
    const want = wanted.get(l.medicineId);
    if (!want) continue;
    const qty = want.qty;
    const m = findMedicine(db, l.medicineId);
    const parts: { batchNo: string; expiryDate: string; quantity: number; purchaseCost?: number }[] = [];
    let rest = qty;
    for (const b of [...l.batches].sort((a, c) => c.expiryDate.localeCompare(a.expiryDate))) {
      const take = Math.min(b.quantity - (b.returned ?? 0), rest);
      if (take <= 0) continue;
      parts.push({ batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: take, purchaseCost: b.purchaseCost });
      b.returned = (b.returned ?? 0) + take;
      rest -= take;
    }
    if (rest > 0) {
      const latest = [...m.batches].sort((a, c) => c.expiryDate.localeCompare(a.expiryDate))[0];
      if (!latest) throw new ApiError(409, `${l.medicineName} has no batch to return the units to`);
      parts.push({ batchNo: latest.batchNo, expiryDate: latest.expiryDate, quantity: rest, purchaseCost: latest.purchaseCost });
    }
    for (const p of parts) {
      const b = m.batches.find((x) => x.batchNo === p.batchNo);
      if (b) b.quantity += p.quantity;
      else m.batches.push({ id: uid('b'), batchNo: p.batchNo, expiryDate: p.expiryDate, quantity: p.quantity, purchaseCost: p.purchaseCost ?? m.purchaseCost, receivedAt: at });
      db.movements.push({ id: uid('mv'), at, medicineId: m.id, batchNo: p.batchNo, change: p.quantity, reason: 'return', refId: sale.id, refNo: returnNo, note: `Returned from ${sale.invoiceNo}`, by });
    }
    m.updatedAt = at;
    const cost = round2(parts.reduce((s, p) => s + p.quantity * (p.purchaseCost ?? l.unitCost ?? m.purchaseCost), 0));
    // Less the line's share of a bill discount.
    const leftTotal = round2(l.lineTotal - (l.returnedTotal ?? 0));
    const share = l.grossTotal ? l.lineTotal / l.grossTotal : 1;
    const amount =
      qty === left(l)
        ? leftTotal
        : Math.min(leftTotal, round2((want.boxes * (l.boxPrice ?? 0) + want.loose * l.unitPrice) * share));
    items.push({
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
    l.returnedQty = (l.returnedQty ?? 0) + qty;
    if (l.boxes) l.returnedBoxes = (l.returnedBoxes ?? 0) + want.boxes;
    l.returnedTotal = round2((l.returnedTotal ?? 0) + amount);
    l.returnedCost = round2((l.returnedCost ?? 0) + cost);
  }
  const refund = round2(items.reduce((s, r) => s + r.amount, 0));
  const cost = round2(items.reduce((s, r) => s + r.cost, 0));
  sale.returns = [...(sale.returns ?? []), { returnNo, at, by, reason: (body.reason ?? '').trim() || undefined, items, refund, cost }];
  sale.returnedTotal = round2((sale.returnedTotal ?? 0) + refund);
  sale.returnedCost = round2((sale.returnedCost ?? 0) + cost);
  return sale;
};

// A bill discount, as on the server: % or Rs, at most maxDiscountPercent of
// the bill, spread over the lines by their totals (cents to the largest line).
const given = (v: unknown) => v !== undefined && v !== null && v !== '';
const readDiscount = (db: DB, body: { discount?: unknown; discountPercent?: unknown }, subTotal: number) => {
  if (!given(body.discount) && !given(body.discountPercent)) return { amount: 0 } as { amount: number; percent?: number };
  const maxPercent = db.receipt?.maxDiscountPercent ?? RECEIPT_DEFAULTS.maxDiscountPercent;
  if (given(body.discountPercent)) {
    const pct = Number(body.discountPercent);
    if (!Number.isFinite(pct) || pct < 0) throw new ApiError(422, 'Discount must be 0 or more');
    if (pct > maxPercent) throw new ApiError(422, `Discount can be at most ${maxPercent}% of the bill`);
    return { amount: round2((subTotal * pct) / 100), percent: round2(pct) };
  }
  const amount = Number(body.discount);
  if (!Number.isFinite(amount) || amount < 0) throw new ApiError(422, 'Discount must be 0 or more');
  const max = round2((subTotal * maxPercent) / 100);
  if (round2(amount) > max)
    throw new ApiError(422, `Discount can be at most ${maxPercent}% of the bill (Rs ${max.toFixed(2)})`);
  return { amount: round2(amount) } as { amount: number; percent?: number };
};
const spreadDiscount = (lines: SaleLine[], amount: number): SaleLine[] => {
  if (!(amount > 0)) return lines;
  const subTotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  let largest = 0;
  lines.forEach((l, i) => {
    if (l.lineTotal > lines[largest].lineTotal) largest = i;
  });
  const shares = lines.map((l) => round2((amount * l.lineTotal) / subTotal));
  shares[largest] = round2(shares[largest] + amount - shares.reduce((s, x) => s + x, 0));
  return lines.map((l, i) => ({ ...l, grossTotal: l.lineTotal, discount: shares[i], lineTotal: round2(l.lineTotal - shares[i]) }));
};

const createSale = (
  db: DB,
  input: {
    patientId?: string | null;
    doctorId?: string | null;
    items: { medicineId: string; quantity: number; boxes?: number }[];
    by: { id: string; name: string };
    at?: string;
    discount?: unknown;
    discountPercent?: unknown;
  },
): Sale => {
  if (!Array.isArray(input.items) || input.items.length === 0)
    throw new ApiError(422, 'Add at least one medicine');

  // Merge duplicate lines of the same medicine: loose units and whole boxes.
  const merged = new Map<string, { loose: number; boxes: number }>();
  for (const it of input.items) {
    const loose = wholeOrZero(it.quantity, 'Quantity');
    const boxes = wholeOrZero(it.boxes, 'Boxes');
    if (loose + boxes === 0) throw new ApiError(422, 'Quantity must be a whole number greater than 0');
    const p = merged.get(it.medicineId) ?? { loose: 0, boxes: 0 };
    merged.set(it.medicineId, { loose: p.loose + loose, boxes: p.boxes + boxes });
  }

  const patient = input.patientId ? findPatient(db, input.patientId) : null;
  let doctor: { id: string; name: string } | null = null;
  if (input.doctorId) {
    const d = db.users.find((u) => u.id === input.doctorId && u.role === 'doctor');
    if (!d) throw new ApiError(404, 'Doctor not found');
    if (!d.isActive) throw new ApiError(422, `${d.name}'s account is disabled`);
    doctor = { id: d.id, name: d.name };
  }

  // Validate everything first.
  const unitsOf = new Map<string, number>();
  for (const [medicineId, want] of merged) {
    const m = withStock(findMedicine(db, medicineId));
    if (want.boxes && !hasPack(m)) throw new ApiError(422, `${m.name} is not sold by the box`);
    const qty = want.boxes * (m.packSize ?? 0) + want.loose;
    unitsOf.set(medicineId, qty);
    if (qty > m.availableQty)
      throw new ApiError(
        409,
        m.availableQty === 0
          ? `${m.name} is out of stock`
          : `Only ${m.availableQty} unit(s) of ${m.name} available${hasPack(m) ? ` (${packTextOf(m.availableQty, m.packSize!)})` : ''}, ${qty} requested`,
      );
  }

  // The discount is checked before any stock changes.
  let gross = 0;
  for (const [medicineId, want] of merged) {
    const m = findMedicine(db, medicineId);
    gross += m.salePrice * want.loose + (want.boxes ? want.boxes * boxPriceOf(m)! : 0);
  }
  const off = readDiscount(db, input, round2(gross));

  const at = input.at ?? new Date().toISOString();
  db.counters.invoice += 1;
  const invoiceNo = `INV-${pad(db.counters.invoice)}`;
  const saleId = uid('s');

  const items: SaleLine[] = [];
  for (const [medicineId, want] of merged) {
    const m = findMedicine(db, medicineId);
    const qty = unitsOf.get(medicineId)!;
    let remaining = qty;
    const used: SaleLine['batches'] = [];
    const sellable = m.batches
      .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    for (const b of sellable) {
      if (remaining === 0) break;
      const take = Math.min(b.quantity, remaining);
      b.quantity -= take;
      remaining -= take;
      used.push({ batchNo: b.batchNo, expiryDate: b.expiryDate, quantity: take, purchaseCost: b.purchaseCost });
      db.movements.push({
        id: uid('mv'),
        at,
        medicineId: m.id,
        batchNo: b.batchNo,
        change: -take,
        reason: 'sale',
        refId: saleId,
        refNo: invoiceNo,
        by: input.by,
      });
    }
    m.updatedAt = at;
    items.push({
      medicineId: m.id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      quantity: qty,
      unitPrice: m.salePrice,
      ...(want.boxes ? { boxes: want.boxes, packSize: m.packSize, boxPrice: boxPriceOf(m)! } : {}),
      lineTotal: round2(m.salePrice * want.loose + (want.boxes ? want.boxes * boxPriceOf(m)! : 0)),
      unitCost: round2(costOf(used) / qty),
      costTotal: round2(costOf(used)),
      batches: used,
    });
  }

  const subTotal = round2(items.reduce((s, l) => s + l.lineTotal, 0));
  const lines = spreadDiscount(items, off.amount);
  const sale: Sale = {
    id: saleId,
    invoiceNo,
    createdAt: at,
    patient: patient ? patientRef(patient) : null,
    items: lines,
    ...(off.amount > 0
      ? { subTotal, discount: off.amount, ...(off.percent != null ? { discountPercent: off.percent } : {}) }
      : {}),
    grandTotal: round2(lines.reduce((s, l) => s + l.lineTotal, 0)),
    costTotal: round2(items.reduce((s, l) => s + (l.costTotal ?? 0), 0)),
    soldBy: input.by,
    type: 'counter',
    doctor,
  };
  db.sales.push(sale);
  return sale;
};

// ---------------------------------------------------------------------------
// Seeding (first run only)
// ---------------------------------------------------------------------------

const getDB = (): DB => {
  const existing = readDB();
  if (existing) return existing;

  const db = seedDB();
  const pharmacist = db.users.find((u) => u.role === 'pharmacist')!;
  const doctorUser = db.users.find((u) => u.role === 'doctor')!;
  const by = { id: pharmacist.id, name: pharmacist.name };
  const doctors = db.users.filter((u) => u.role === 'doctor');
  for (const s of LAST_MONTH_ACTIVITY)
    createSale(db, {
      patientId: s.patient === null ? null : db.patients[s.patient].id,
      doctorId: doctors[s.doctor].id,
      items: s.items.map(([i, q]) => ({ medicineId: db.medicines[i].id, quantity: q })),
      by,
      at: lastMonthAt(s.day, s.hour),
    });
  for (const s of SEED_ACTIVITY) {
    createSale(db, {
      patientId: s.patient === null ? null : db.patients[s.patient].id,
      doctorId: s.doctor === null ? null : doctors[s.doctor].id,
      items: s.items.map(([i, q]) => ({ medicineId: db.medicines[i].id, quantity: q })),
      by,
      at: atTime(s.daysAgo, s.hour),
    });
  }
  const doc = { id: doctorUser.id, name: doctorUser.name };
  // A purchase request from Dr. Kamran's sales last month, already ordered.
  const qty = new Map<number, number>();
  for (const x of LAST_MONTH_ACTIVITY)
    if (x.doctor === 0) for (const [i, q] of x.items) qty.set(i, (qty.get(i) ?? 0) + q);
  const poItems = [...qty].map(([i, quantity]) => {
    const m = db.medicines[i];
    return { medicineId: m.id, medicineName: m.name, company: m.company, formula: m.formula, strength: m.strength, dosageForm: m.dosageForm, soldQty: quantity, quantity };
  });
  poItems.sort((x, y) => x.company.localeCompare(y.company) || x.medicineName.localeCompare(y.medicineName));
  const lm = subMonths(new Date(), 1);
  db.counters.purchaseRequest = 1;
  db.purchaseRequests.push({
    id: uid('pr'),
    requestNo: 'PR-0001',
    createdAt: atTime(2, 17),
    updatedAt: atTime(1, 10),
    doctor: doc,
    period: { from: format(startOfMonth(lm), 'yyyy-MM-dd'), to: format(endOfMonth(lm), 'yyyy-MM-dd') },
    items: poItems,
    note: 'Restock after last month',
    status: 'ordered',
    source: 'staff',
    vendor: { id: 'u_vendor', name: 'Medi Supplies Co.' },
    // The old bill sent with it: each line at the medicine's purchase cost.
    orderBill: {
      items: poItems.map((l) => {
        const unitPrice = db.medicines.find((m) => m.id === l.medicineId)!.purchaseCost;
        return { medicineId: l.medicineId, medicineName: l.medicineName, quantity: l.quantity, unitPrice, amount: round2(unitPrice * l.quantity) };
      }),
      total: round2(poItems.reduce((n, l) => n + db.medicines.find((m) => m.id === l.medicineId)!.purchaseCost * l.quantity, 0)),
      at: atTime(1, 10),
      by,
    },
    createdBy: by,
    history: [
      { status: 'pending', at: atTime(2, 17), by },
      { status: 'ordered', at: atTime(1, 10), by },
    ],
  });
  // Vendor price lists (per unit), the same as the API's seed: both vendors
  // sell GSK and Abbott; Zenith is cheaper on some; Medi is Brufen's default.
  const VP: [vendor: number, med: number, price: number, isDefault?: boolean][] = [
    [0, 0, 1.6], [1, 0, 1.5], [0, 3, 38], [1, 3, 36.5], [0, 2, 4.1, true], [1, 2, 3.9],
    [0, 15, 7.5], [1, 15, 7.8], [0, 6, 11], [0, 8, 14], [1, 12, 4.8], [1, 14, 1.1],
  ];
  db.vendorPrices = VP.map(([v, i, price, isDefault]) => ({
    vendorId: v ? 'u_vendor2' : 'u_vendor',
    medicineId: `m_${i + 1}`,
    price,
    isDefault: !!isDefault,
    source: 'admin' as const,
  }));
  db.processed = {};
  saveDB(db);
  return db;
};

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

type Handler = (ctx: Ctx) => any;
interface RouteDef {
  method: string;
  pattern: RegExp;
  keys: string[];
  roles: UserRole[] | 'public';
  handler: Handler;
  writes?: boolean;
}

const routes: RouteDef[] = [];
const route = (
  method: string,
  path: string,
  roles: UserRole[] | 'public',
  handler: Handler,
) => {
  const keys: string[] = [];
  const pattern = new RegExp(
    '^' +
      path.replace(/:(\w+)/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      }) +
      '$',
  );
  routes.push({ method, pattern, keys, roles, handler, writes: method !== 'get' });
};

// ADMIN here means "pharmacy staff" (admin or pharmacist), as in the API.
const ADMIN: UserRole[] = ['admin', 'pharmacist'];
const BOTH: UserRole[] = ['admin', 'pharmacist', 'doctor'];
const ADMIN_ONLY: UserRole[] = ['admin'];
// Purchase requests and doctor sales: the admin, and doctors for their own.
const ADMIN_DOCTOR: UserRole[] = ['admin', 'doctor'];

// --- Auth ------------------------------------------------------------------

route('post', 'auth/login', 'public', ({ db, body }) => {
  const email = String(body.email ?? '').trim().toLowerCase();
  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user || user.password !== body.password)
    throw new ApiError(401, 'Invalid credentials');
  if (!user.isActive) throw new ApiError(403, 'This account is disabled');
  user.lastLoginAt = new Date().toISOString();
  return {
    token: `mock.${user.id}`,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
});

route('post', 'auth/logout', BOTH, () => ({}));
route('get', 'auth/me', BOTH, ({ db, user }) => {
  const u = findUser(db, user.id);
  return { id: u.id, name: u.name, email: u.email, role: u.role };
});

// --- Users (admin only) ------------------------------------------------------

const ROLES: UserRole[] = ['admin', 'pharmacist', 'doctor', 'vendor'];
const userView = ({ password: _password, ...u }: DB['users'][number]) => u;
const readUser = (db: DB, body: any, exceptId?: string) => {
  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!name) throw new ApiError(422, 'Name is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(422, 'Email is not valid');
  if (body.role !== undefined && !ROLES.includes(body.role))
    throw new ApiError(422, 'Role must be admin, pharmacist, doctor or vendor');
  if (db.users.some((u) => u.email === email && u.id !== exceptId))
    throw new ApiError(409, `An account with ${email} already exists`);
  return { name, email };
};
const readPassword = (v: any) => {
  if (typeof v !== 'string' || v.length < 6)
    throw new ApiError(422, 'Password must be at least 6 characters');
  return v;
};
const findUser = (db: DB, id: string) => {
  const u = db.users.find((x) => x.id === id);
  if (!u) throw new ApiError(404, 'User not found');
  return u;
};

route('get', 'users', ADMIN_ONLY, ({ db, query }) => {
  const search = query.get('search') ?? '';
  const role = query.get('role') ?? '';
  return db.users
    .filter((u) => (!role || role === 'all' || u.role === role) && matches(search, u.name, u.email))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name))
    .map(userView);
});

route('get', 'users/vendors', ADMIN_ONLY, ({ db, query }) => {
  const search = query.get('search') ?? '';
  const round2 = (n: number) => Math.round(n * 100) / 100;
  return db.users
    .filter((u) => u.role === 'vendor' && matches(search, u.name, u.email))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => {
      const prs = db.purchaseRequests.filter((p) => p.vendor?.id === u.id && p.status !== 'cancelled');
      const got = prs.filter((p) => p.status === 'received');
      return {
        ...userView(u),
        companies: u.companies ?? [],
        orders: prs.length,
        open: prs.filter((p) => ['ordered', 'accepted', 'dispatched'].includes(p.status)).length,
        received: got.length,
        billed: round2(got.reduce((t, p) => t + (p.bill?.total ?? 0), 0)),
        unpaid: round2(got.filter((p) => p.payment?.status !== 'paid').reduce((t, p) => t + (p.bill?.total ?? 0), 0)),
        lastOrderAt: prs.reduce<string | null>((m, p) => (!m || p.createdAt > m ? p.createdAt : m), null),
      };
    });
});

// A vendor's company list: trimmed, no blanks or duplicates (case ignored), sorted.
function readCompanies(list: unknown): string[] {
  if (!Array.isArray(list)) throw new ApiError(422, 'Companies must be a list');
  const seen = new Map<string, string>();
  for (const c of list) {
    const name = String(c ?? '').trim();
    if (!name) continue;
    if (name.length > 80) throw new ApiError(422, `Company name "${name.slice(0, 20)}…" is too long`);
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  if (seen.size > 100) throw new ApiError(422, 'At most 100 companies');
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

route('post', 'users', ADMIN_ONLY, ({ db, body, user }) => {
  const fields = readUser(db, body);
  if (body.role === undefined) throw new ApiError(422, 'Role is required');
  const companies = body.role === 'vendor' && body.companies !== undefined ? readCompanies(body.companies) : undefined;
  const now = new Date().toISOString();
  const u = {
    id: uid('u'),
    ...fields,
    role: body.role as UserRole,
    password: readPassword(body.password),
    isActive: true,
    lastLoginAt: null,
    createdBy: user.name,
    ...(companies ? { companies } : {}),
    createdAt: now,
    updatedAt: now,
  };
  db.users.push(u);
  return userView(u);
});

route('put', 'users/:id', ADMIN_ONLY, ({ db, body, params, user }) => {
  const u = findUser(db, params.id);
  // The email (the sign-in) and the role cannot be changed; sending them back is fine.
  const { name } = readUser(db, { ...body, email: body.email ?? u.email }, u.id);
  if (body.email !== undefined && String(body.email).trim().toLowerCase() !== u.email) throw new ApiError(422, 'The email cannot be changed');
  if (body.role !== undefined && body.role !== u.role) throw new ApiError(422, 'The role cannot be changed');
  const isActive = body.isActive === undefined ? u.isActive : body.isActive === true;
  if (u.id === user.id && !isActive) throw new ApiError(422, 'You cannot disable your own account');
  Object.assign(u, { name, isActive, updatedAt: new Date().toISOString() });
  return userView(u);
});

route('put', 'users/:id/password', ADMIN_ONLY, ({ db, body, params }) => {
  const u = findUser(db, params.id);
  u.password = readPassword(body.password);
  u.updatedAt = new Date().toISOString();
  return {};
});

// --- Vendors: companies, price lists, defaults (admin) ----------------------

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const activeVendors = (db: DB) =>
  db.users.filter((u) => u.role === 'vendor' && u.isActive).sort((a, b) => a.name.localeCompare(b.name));
// Who can supply a medicine and who is picked: default, else lowest price,
// else who supplies the company, else the only vendor (see helpers/vendorChoice.js).
const vendorChoice = (db: DB, med: { id?: string; company: string }, vendors = activeVendors(db)) => {
  const options = vendors
    .map((v) => {
      const row = med.id ? (db.vendorPrices ?? []).find((r) => r.vendorId === v.id && r.medicineId === med.id) : undefined;
      const suppliesCompany = (v.companies ?? []).some((c) => norm(c) === norm(med.company));
      if (!row && !suppliesCompany) return null;
      return { vendorId: v.id, name: v.name, price: row?.price ?? null, isDefault: !!row?.isDefault, suppliesCompany };
    })
    .filter((o): o is NonNullable<typeof o> => !!o)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.price ?? Infinity) - (b.price ?? Infinity) || a.name.localeCompare(b.name));
  const best = options[0];
  const chosen = best?.isDefault
    ? { vendorId: best.vendorId, reason: 'default' as const }
    : best && best.price != null
      ? { vendorId: best.vendorId, reason: 'lowest' as const }
      : best
        ? { vendorId: best.vendorId, reason: 'company' as const }
        : vendors.length === 1
          ? { vendorId: vendors[0].id, reason: 'only' as const }
          : { vendorId: null, reason: null };
  return { options, chosen };
};
const vendorRow = (db: DB, vendorId: string, medicineId: string) => {
  db.vendorPrices ??= [];
  let r = db.vendorPrices.find((x) => x.vendorId === vendorId && x.medicineId === medicineId);
  if (!r) {
    r = { vendorId, medicineId, price: null, isDefault: false, source: 'admin' };
    db.vendorPrices.push(r);
  }
  return r;
};
const dropEmptyRows = (db: DB) => {
  db.vendorPrices = (db.vendorPrices ?? []).filter((r) => r.price != null || r.isDefault);
};
const learnPrice = (db: DB, vendorId: string, medicineId: string, price: number, _by: Actor) => {
  Object.assign(vendorRow(db, vendorId, medicineId), { price, source: 'bill' });
};
const findVendorAccount = (db: DB, id: string) => {
  const v = db.users.find((u) => u.id === id && u.role === 'vendor');
  if (!v) throw new ApiError(404, 'Vendor not found');
  return v;
};

route('get', 'vendors/medicines', ADMIN_ONLY, ({ db, query }) => {
  const company = query.get('company') ?? '';
  const formula = query.get('formula') ?? '';
  const search = query.get('search') ?? '';
  const vendorId = query.get('vendorId') ?? '';
  const vendors = activeVendors(db);
  return db.medicines
    .filter((m) => (!company || m.company === company) && (!formula || m.formula === formula) && matches(search, m.name, m.brandName, m.company, m.formula))
    .sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name))
    .map((m) => {
      const c = vendorChoice(db, m, vendors);
      const priced = c.options.filter((o) => o.price != null).map((o) => o.price!);
      return {
        medicine: { id: m.id, name: m.name, strength: m.strength, company: m.company, formula: m.formula, dosageForm: m.dosageForm, packSize: m.packSize ?? 0, purchaseCost: m.purchaseCost },
        ...c,
        lowest: priced.length ? Math.min(...priced) : null,
      };
    })
    .filter((r) => !vendorId || r.options.some((o) => o.vendorId === vendorId));
});

route('get', 'vendors/options', ADMIN_ONLY, ({ db, query }) => {
  const ids = (query.get('medicineIds') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const companies = (query.get('companies') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const vendors = activeVendors(db);
  return {
    vendors: vendors.map((v) => ({ id: v.id, name: v.name, companies: v.companies ?? [] })),
    medicines: Object.fromEntries(ids.map((id) => findMedicine(db, id)).map((m) => [m.id, vendorChoice(db, m, vendors)])),
    companies: Object.fromEntries(companies.map((c) => [c, vendorChoice(db, { company: c }, vendors)])),
  };
});

route('put', 'vendors/:id/companies', ADMIN_ONLY, ({ db, params, body }) => {
  const v = findVendorAccount(db, params.id);
  v.companies = readCompanies(body.companies);
  return { id: v.id, companies: v.companies };
});

route('put', 'vendors/:id/prices', ADMIN_ONLY, ({ db, params, body }) => {
  const v = findVendorAccount(db, params.id);
  const input: any[] = Array.isArray(body.prices) ? body.prices : [];
  if (input.length === 0) throw new ApiError(422, 'Enter at least one price');
  const seen = new Set<string>();
  const rows = input.map((p) => {
    const m = findMedicine(db, p?.medicineId);
    if (seen.has(m.id)) throw new ApiError(422, 'The same medicine is listed twice');
    seen.add(m.id);
    let price: number | null = null;
    if (p.price !== null && p.price !== undefined && p.price !== '') {
      price = Number(p.price);
      if (!Number.isFinite(price) || price <= 0) throw new ApiError(422, `Price of ${m.name} must be more than 0`);
      price = round4(price);
    }
    return { m, price };
  });
  for (const { m, price } of rows) Object.assign(vendorRow(db, v.id, m.id), { price, source: 'admin' });
  dropEmptyRows(db);
  return {};
});

route('put', 'vendors/:id/default', ADMIN_ONLY, ({ db, params, body }) => {
  const v = findVendorAccount(db, params.id);
  if (!v.isActive) throw new ApiError(422, `${v.name}'s account is disabled`);
  const m = findMedicine(db, body.medicineId);
  const on = body.isDefault === true;
  if (on) for (const r of db.vendorPrices ?? []) if (r.medicineId === m.id) r.isDefault = false;
  vendorRow(db, v.id, m.id).isDefault = on;
  dropEmptyRows(db);
  return {};
});

// --- Medicines ------------------------------------------------------------

route('get', 'medicines', BOTH, ({ db, query, user }) => {
  const search = query.get('search') ?? '';
  const filter = query.get('filter') ?? 'all';
  const field = query.get('field') ?? 'any'; // any | name | company | formula
  const t = today();
  return db.medicines
    .map(withStock)
    .filter((m) =>
      field === 'name'
        ? matches(search, m.name, m.brandName)
        : field === 'company'
          ? matches(search, m.company)
          : field === 'formula'
            ? matches(search, m.formula)
            : matches(search, m.name, m.brandName, m.company, m.formula),
    )
    .filter((m) => {
      switch (filter) {
        case 'available':
          return m.availableQty > 0;
        case 'low':
          return m.isLowStock;
        case 'out':
          return m.availableQty === 0;
        case 'expired':
          return m.expiredQty > 0;
        case 'near_expiry':
          return m.batches.some(
            (b) => b.quantity > 0 && !isExpired(b.expiryDate) && daysBetween(t, b.expiryDate) <= NEAR_EXPIRY_DAYS,
          );
        default:
          return true;
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => forRole(m, user.role));
});

route('get', 'medicines/:id', BOTH, ({ db, params, user }) =>
  forRole(withStock(findMedicine(db, params.id)), user.role),
);

const readMedicineBody = (body: any) => ({
  name: required(body.name, 'Medicine name'),
  brandName: (body.brandName ?? '').trim(),
  company: required(body.company, 'Company'),
  formula: required(body.formula, 'Formula'),
  strength: (body.strength ?? '').trim(),
  dosageForm: body.dosageForm ?? '',
  purchaseCost: nonNegative(body.purchaseCost, 'Purchase cost'),
  salePrice: nonNegative(body.salePrice, 'Sale price'),
  minStock: Math.floor(nonNegative(body.minStock, 'Minimum stock')),
  ...readPack(body),
});

route('post', 'medicines', ADMIN, ({ db, body, user }) => {
  const fields = readMedicineBody(body);
  const dup = db.medicines.find(
    (m) =>
      m.name.toLowerCase() === fields.name.toLowerCase() &&
      m.company.toLowerCase() === fields.company.toLowerCase() &&
      (m.strength ?? '').toLowerCase() === fields.strength.toLowerCase(),
  );
  if (dup)
    throw new ApiError(409, `${dup.name} ${dup.strength ?? ''} by ${dup.company} already exists`);

  const at = new Date().toISOString();
  const m: MedicineRecord = {
    id: uid('m'),
    ...fields,
    batches: [],
    priceHistory: [
      {
        changedAt: at,
        changedBy: user.name,
        purchaseCost: fields.purchaseCost,
        salePrice: fields.salePrice,
        ...(fields.packPrice != null ? { packPrice: fields.packPrice } : {}),
      },
    ],
    createdAt: at,
    updatedAt: at,
  };
  const ob = body.openingBatch;
  if (ob && (ob.batchNo || ob.quantity)) {
    receiveStock(
      db,
      m,
      {
        batchNo: required(ob.batchNo, 'Batch number'),
        expiryDate: validDate(ob.expiryDate, 'Expiry date'),
        quantity: positiveInt(ob.quantity, 'Opening quantity') * unitSize(ob.unit, fields, 'Opening stock'),
        purchaseCost: fields.purchaseCost,
      },
      user,
      'opening',
    );
  }
  db.medicines.push(m);
  return withStock(m);
});

route('put', 'medicines/:id', ADMIN, ({ db, params, body, user }) => {
  const m = findMedicine(db, params.id);
  const fields = readMedicineBody(body);
  const priceChanged =
    fields.purchaseCost !== m.purchaseCost || fields.salePrice !== m.salePrice || fields.packPrice !== (m.packPrice ?? null);
  Object.assign(m, fields, { updatedAt: new Date().toISOString() });
  // Past sales keep their own unitPrice, so this only affects new sales.
  if (priceChanged)
    m.priceHistory.push({
      changedAt: m.updatedAt,
      changedBy: user.name,
      purchaseCost: fields.purchaseCost,
      salePrice: fields.salePrice,
      ...(fields.packPrice != null ? { packPrice: fields.packPrice } : {}),
    });
  return withStock(m);
});

route('post', 'medicines/:id/receive', ADMIN, ({ db, params, body, user }) => {
  const m = findMedicine(db, params.id);
  const expiryDate = validDate(body.expiryDate, 'Expiry date');
  if (isExpired(expiryDate))
    throw new ApiError(422, 'This batch is already expired and cannot be received');
  // unit "box": quantity in boxes, purchaseCost per box.
  const size = unitSize(body.unit, m, m.name);
  const qty = positiveInt(body.quantity, 'Quantity');
  const cost =
    body.purchaseCost === undefined || body.purchaseCost === ''
      ? m.purchaseCost
      : round4(nonNegative(body.purchaseCost, 'Purchase cost') / size);
  const note = (body.note ?? '').trim();
  receiveStock(
    db,
    m,
    {
      batchNo: required(body.batchNo, 'Batch number'),
      expiryDate,
      quantity: qty * size,
      purchaseCost: cost,
      note: size > 1 ? [`${qty} box of ${size}`, note].filter(Boolean).join(' · ') : note,
    },
    user,
    'receipt',
  );
  return withStock(m);
});

route('get', 'medicines/:id/movements', ADMIN, ({ db, params }) => {
  findMedicine(db, params.id);
  return db.movements
    .filter((mv) => mv.medicineId === params.id)
    .sort((a, b) => b.at.localeCompare(a.at));
});

// --- Patients -------------------------------------------------------------

route('get', 'patients', BOTH, ({ db, query }) => {
  const search = query.get('search') ?? '';
  return db.patients
    .filter((p) => matches(search, p.name, p.phone, p.identifier))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});

const readPatientBody = (body: any) => {
  const name = required(body.name, 'Patient name');
  const phone = required(body.phone, 'Contact number');
  if (!/^[0-9+\-\s()]{7,20}$/.test(phone))
    throw new ApiError(422, 'Contact number is not valid');
  return { name, phone, identifier: (body.identifier ?? '').trim() };
};

const digits = (s: string) => s.replace(/\D/g, '');

route('post', 'patients', BOTH, ({ db, body }) => {
  const fields = readPatientBody(body);
  const dup = db.patients.find(
    (p) =>
      (digits(p.phone) === digits(fields.phone) &&
        p.name.toLowerCase() === fields.name.toLowerCase()) ||
      (fields.identifier &&
        p.identifier?.toLowerCase() === fields.identifier.toLowerCase()),
  );
  if (dup) throw new ApiError(409, `Patient already exists: ${dup.name} (${dup.phone})`);
  const p = { id: uid('p'), ...fields, createdAt: new Date().toISOString() };
  db.patients.push(p);
  return p;
});

route('put', 'patients/:id', ADMIN, ({ db, params, body }) => {
  const p = findPatient(db, params.id);
  Object.assign(p, readPatientBody(body));
  return p;
});

route('get', 'patients/:id/history', ADMIN, ({ db, params }) => {
  const patient = findPatient(db, params.id);
  return {
    patient,
    sales: db.sales
      .filter((s) => s.patient?.id === patient.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
});

// --- Sales ----------------------------------------------------------------

// A sale as a pharmacist sees it: no cost or profit (the admin's).
const forCashier = (sale: any): any => {
  if (!sale) return sale;
  const { costTotal: _c, returnedCost: _rc, profit: _p, margin: _m, costEstimated: _e, ...rest } = sale;
  return {
    ...rest,
    items: (sale.items ?? []).map(({ unitCost: _u, costTotal: _lc, returnedCost: _lr, profit: _lp, margin: _lm, batches, ...l }: any) => ({
      ...l,
      ...(batches ? { batches: batches.map(({ purchaseCost: _pc, ...b }: any) => b) } : {}),
    })),
    returns: (sale.returns ?? []).map(({ cost: _rc2, items, ...r }: any) => ({ ...r, items: (items ?? []).map(({ cost: _ic, ...i }: any) => i) })),
  };
};
const shownSale = (user: Actor, sale: any) => (user.role === 'admin' ? sale : forCashier(sale));

route('get', 'sales', ADMIN, ({ db, query, user }) => {
  const date = query.get('date');
  const from = query.get('from');
  const to = query.get('to');
  const search = query.get('search') ?? '';
  const doctorId = query.get('doctorId') ?? '';
  const method = query.get('paymentMethod') ?? '';
  const soldByIn = query.get('soldBy') ?? '';
  const soldBy = soldByIn === 'me' ? user.id : soldByIn;
  if (soldBy && !db.users.some((u) => u.id === soldBy)) throw new ApiError(422, 'User is not valid');
  if (method && !PAYMENT_METHODS.includes(method as PaymentMethod)) throw new ApiError(422, 'Unknown payment method');
  return db.sales
    .filter((s) => {
      // My Sales: those the user took payment for and those paid for their bills.
      if (soldBy && s.soldBy.id !== soldBy && s.bill?.by.id !== soldBy) return false;
      if (doctorId && s.doctor?.id !== doctorId) return false;
      if (method && methodOf(s.payment) !== method) return false;
      const day = localDay(s.createdAt);
      if (date && day !== date) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
      return matches(search, s.invoiceNo, s.patient?.name, s.patient?.phone, s.doctor?.name);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((s) => shownSale(user, withProfit(db, s)));
});

// One row per medicine sold in a period: company, quantity, cost, sale, profit, margin.
route('get', 'sales/by-medicine', ADMIN, ({ db, query }) => {
  const from = query.get('from') || format(new Date(), 'yyyy-MM-dd');
  const to = query.get('to') || from;
  if (from > to) throw new ApiError(422, 'From date must be before To date');
  const sales = db.sales
    .filter((s) => {
      const day = localDay(s.createdAt);
      return day >= from && day <= to;
    })
    .map((s) => withProfit(db, s));
  const map = new Map<string, MedicineSalesRow>();
  for (const s of sales)
    for (const l of s.items) {
      const qty = l.quantity - (l.returnedQty ?? 0);
      if (qty <= 0) continue;
      const r = map.get(l.medicineId) ?? {
        medicineId: l.medicineId,
        medicineName: l.medicineName,
        company: l.company,
        formula: l.formula,
        strength: l.strength,
        dosageForm: l.dosageForm,
        quantity: 0,
        sales: 0,
        unitCost: 0,
        unitPrice: 0,
        costTotal: 0,
        saleTotal: 0,
        profit: 0,
        margin: 0,
      };
      r.quantity += qty;
      r.sales += 1;
      r.costTotal += (l.costTotal ?? 0) - (l.returnedCost ?? 0);
      r.saleTotal += l.lineTotal - (l.returnedTotal ?? 0);
      map.set(l.medicineId, r);
    }
  const all = [...map.values()]
    .map((r) => {
      const costTotal = round2(r.costTotal);
      const saleTotal = round2(r.saleTotal);
      const profit = round2(saleTotal - costTotal);
      return { ...r, costTotal, saleTotal, profit, margin: marginOf(profit, saleTotal), unitCost: round2(costTotal / r.quantity), unitPrice: round2(saleTotal / r.quantity) };
    })
    .sort((a, b) => b.saleTotal - a.saleTotal || a.medicineName.localeCompare(b.medicineName));
  const company = query.get('company') ?? '';
  const search = query.get('search') ?? '';
  const rows = all.filter((r) => (!company || r.company === company) && matches(search, r.medicineName, r.company, r.formula));
  const sum = (k: 'costTotal' | 'saleTotal' | 'profit') => round2(rows.reduce((x, r) => x + r[k], 0));
  const report: MedicineSalesReport = {
    from,
    to,
    salesCount: sales.length,
    companies: [...new Set(all.map((r) => r.company).filter(Boolean))].sort(),
    rows,
    totals: {
      quantity: rows.reduce((x, r) => x + r.quantity, 0),
      costTotal: sum('costTotal'),
      saleTotal: sum('saleTotal'),
      profit: sum('profit'),
      margin: marginOf(sum('profit'), sum('saleTotal')),
    },
    costEstimated: sales.some((s) => s.costEstimated),
  };
  return report;
});

// The invoice number the next sale should get (a preview for the sale screen).
route('get', 'sales/next-number', ADMIN, ({ db }) => ({ invoiceNo: `INV-${pad(db.counters.invoice + 1)}` }));

// Invoices show the patient, so they are for pharmacy staff only.
route('get', 'sales/:id', ADMIN, ({ db, params, user }) => {
  const sale = db.sales.find((s) => s.id === params.id);
  if (!sale) throw new ApiError(404, 'Invoice not found');
  return shownSale(user, withProfit(db, sale));
});

route('post', 'sales/:id/returns', ADMIN, ({ db, params, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return shownSale(user, withProfit(db, db.sales.find((s) => s.id === prev)!));
  requireCashShift(db, user);
  const sale = createReturn(db, params.id, body, user);
  markProcessed(db, body.clientRequestId, sale.id);
  return shownSale(user, withProfit(db, sale));
});

route('post', 'sales', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return shownSale(user, db.sales.find((s) => s.id === prev));
  requireCashShift(db, user);
  // billId: the pending bill from the bill counter this sale pays (once).
  let bill: Bill | null = null;
  if (body.billId) {
    bill = bills(db).find((b) => b.id === body.billId) ?? null;
    if (!bill) throw new ApiError(404, 'Bill not found');
    if (bill.status === 'paid')
      throw new ApiError(409, `${bill.billNo} is already paid${bill.invoiceNo ? ` (${bill.invoiceNo})` : ''}`);
    if (bill.status === 'cancelled') throw new ApiError(409, `${bill.billNo} was cancelled`);
  }
  const method: PaymentMethod = body.paymentMethod || 'cash';
  if (!PAYMENT_METHODS.includes(method)) throw new ApiError(422, 'Choose cash, card, Easypaisa, JazzCash or bank transfer');
  const reference = typeof body.paymentRef === 'string' ? body.paymentRef.trim() : '';
  if (reference.length > 60) throw new ApiError(422, 'Transaction / reference no. can be at most 60 characters');
  // Cash handed over must cover the total (checked before stock changes).
  let cash: number | null = null;
  if (method === 'cash' && body.cashReceived != null && body.cashReceived !== '') {
    cash = Number(body.cashReceived);
    const due = round2(
      (Array.isArray(body.items) ? body.items : []).reduce(
        (s: number, it: any) => {
          const m = db.medicines.find((x) => x.id === it.medicineId);
          return s + (m?.salePrice ?? 0) * (Number(it.quantity) || 0) + (m ? (boxPriceOf(m) ?? 0) : 0) * (Number(it.boxes) || 0);
        },
        0,
      ),
    );
    const off = readDiscount(db, body, due);
    if (!Number.isFinite(cash) || cash < round2(due - off.amount))
      throw new ApiError(422, `Cash received is less than the total (${round2(due - off.amount).toFixed(2)})`);
  }
  const sale = createSale(db, {
    patientId: body.patientId,
    doctorId: body.doctorId,
    items: body.items,
    by: user,
    discount: body.discount,
    discountPercent: body.discountPercent,
  });
  sale.payment =
    method !== 'cash'
      ? { method, ...(reference ? { reference } : {}) }
      : cash !== null
        ? { method, cash: round2(cash), change: round2(cash - sale.grandTotal) }
        : { method };
  if (bill) {
    sale.bill = { id: bill.id, billNo: bill.billNo, by: bill.createdBy };
    Object.assign(bill, {
      status: 'paid',
      paidAt: sale.createdAt,
      paidBy: { id: user.id, name: user.name },
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
    });
  }
  markProcessed(db, body.clientRequestId, sale.id);
  return shownSale(user, sale);
});

// Sales -> one row per medicine (summary) and one per line, with current
// stock. Never patient details; doctors get no amounts or invoice ids.
const summarize = (db: DB, sales: Sale[], isDoctor: boolean) => {
  const lines: any[] = [];
  const byMedicine = new Map<string, any>();
  for (const s of sales)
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
        ...(isDoctor ? {} : { saleId: s.id, doctor: s.doctor, lineTotal }),
        ...info,
        quantity,
      });
      const row = byMedicine.get(l.medicineId) ?? {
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
      byMedicine.set(l.medicineId, row);
    }
  for (const row of byMedicine.values()) {
    const m = db.medicines.find((x) => x.id === row.medicineId);
    if (m) {
      row.availableQty = withStock(m).availableQty;
      row.minStock = m.minStock;
    }
  }
  const summary = [...byMedicine.values()].sort((a, b) => b.quantity - a.quantity);
  return { lines, summary };
};

// --- Doctor records ---------------------------------------------------------

// Medicines sold on a doctor's prescriptions in a period, never with patient
// details. Doctors get their own; staff choose a doctor or all (doctorId empty).
route('get', 'doctor-records', ADMIN_DOCTOR, ({ db, query, user }) => {
  const isDoctor = user.role === 'doctor';
  const from = validDate(query.get('from'), 'From');
  const to = validDate(query.get('to'), 'To');
  if (from > to) throw new ApiError(422, 'From date must be before To date');
  const doctorId = isDoctor ? user.id : query.get('doctorId') ?? '';
  let doctor: { id: string; name: string } | null = null;
  if (doctorId) {
    const d = db.users.find((u) => u.id === doctorId && u.role === 'doctor');
    if (!d) throw new ApiError(404, 'Doctor not found');
    doctor = { id: d.id, name: d.name };
  }
  const sales = db.sales
    .filter((s) => s.doctor && (!doctor || s.doctor.id === doctor.id))
    .filter((s) => {
      const day = localDay(s.createdAt);
      return day >= from && day <= to;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const { lines, summary } = summarize(db, sales, isDoctor);
  return {
    doctor,
    from,
    to,
    salesCount: sales.length,
    totalUnits: summary.reduce((n, r) => n + r.quantity, 0),
    summary,
    lines,
  };
});

route('get', 'users/doctors', ADMIN, ({ db }) =>
  db.users
    .filter((u) => u.role === 'doctor' && u.isActive)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role })),
);

// --- Purchase requests ------------------------------------------------------

// Vendor orders (staff): pending -> ordered -> accepted (vendor) -> dispatched
// (vendor, with a bill) -> received (payment paid or pending).
// Doctor requests: pending -> approved -> received; no vendor or bill.
const PR_NEXT: Record<PurchaseRequestSource, Record<string, string[]>> = {
  staff: {
    pending: ['ordered', 'cancelled'],
    ordered: ['accepted', 'cancelled'],
    accepted: ['dispatched', 'cancelled'],
    dispatched: ['received', 'cancelled'],
    received: [],
    cancelled: [],
  },
  doctor: { pending: ['approved', 'cancelled'], approved: ['received', 'cancelled'], received: [], cancelled: [] },
};
const PR_STATUSES = ['pending', 'approved', 'ordered', 'accepted', 'dispatched', 'received', 'cancelled'];
const sourceOf = (pr: PurchaseRequest): PurchaseRequestSource =>
  pr.source ?? (pr.createdBy.id === pr.doctor?.id ? 'doctor' : 'staff');

// stock: one entry for each bill line; every line needs an expiry date, the
// batch number defaults to the order number, the quantity to the bill's (0
// leaves the line out). Same rules as the backend.
type StockIn = NonNullable<PurchaseRequest['stockReceived']>[number];
// Units in one of a line's quantity: its box size when ordered by the box.
const lineSize = (l: { packSize?: number }) => ((l.packSize ?? 0) >= 2 ? l.packSize! : 1);
const packOfLine = (unit: unknown, m: { packSize?: number | null }, label: string) => {
  const n = unitSize(unit, m, label);
  return n > 1 ? { packSize: n } : {};
};
const readStockIn = (pr: PurchaseRequest, input: unknown): StockIn[] => {
  if (!Array.isArray(input) || input.length === 0)
    throw new ApiError(422, 'Enter the expiry date of each medicine received, so it can be added to the stock');
  const byId = new Map(input.map((x: any) => [String(x?.medicineId), x]));
  const lines = pr.bill!.items.map((l) => {
    const x = byId.get(l.medicineId);
    byId.delete(l.medicineId);
    if (!x) throw new ApiError(422, `Enter the expiry date of ${l.medicineName}`);
    const quantity = x.quantity == null || x.quantity === '' ? l.quantity : Number(x.quantity);
    if (!Number.isInteger(quantity) || quantity < 0) throw new ApiError(422, `Quantity of ${l.medicineName} must be a whole number`);
    if (quantity === 0) return null;
    const expiryDate = String(x.expiryDate ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw new ApiError(422, `Expiry date of ${l.medicineName} is not a valid date`);
    if (isExpired(expiryDate)) throw new ApiError(422, `${l.medicineName}: that expiry date has passed`);
    const batchNo = String(x.batchNo ?? '').trim() || pr.requestNo;
    // On a line ordered by the box the quantity is boxes: units = boxes x box size.
    const size = lineSize(l);
    return {
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      batchNo,
      expiryDate,
      quantity: quantity * size,
      ...(size > 1 ? { boxes: quantity, packSize: size } : {}),
      purchaseCost: round4(l.unitPrice / size),
    };
  });
  if (byId.size) throw new ApiError(422, "That medicine is not on this order's bill");
  const kept = lines.filter((x): x is StockIn => x !== null);
  if (kept.length === 0) throw new ApiError(422, 'Nothing to add: every quantity is 0');
  return kept;
};
const addStockIn = (db: DB, pr: PurchaseRequest, lines: StockIn[], user: Actor) => {
  // Checked first, so a clash leaves nothing half done.
  for (const x of lines) {
    const m = db.medicines.find((y) => y.id === x.medicineId);
    if (!m) throw new ApiError(404, `${x.medicineName} not found`);
    const b = m.batches.find((y) => y.batchNo.toLowerCase() === x.batchNo.toLowerCase());
    if (b && b.expiryDate !== x.expiryDate)
      throw new ApiError(409, `Batch ${b.batchNo} already exists with expiry ${b.expiryDate}. Use a different batch number.`);
  }
  for (const x of lines)
    receiveStock(
      db,
      db.medicines.find((y) => y.id === x.medicineId)!,
      { batchNo: x.batchNo, expiryDate: x.expiryDate, quantity: x.quantity, purchaseCost: x.purchaseCost, note: `From ${pr.requestNo}` },
      { id: user.id, name: user.name },
      'receipt',
    );
  pr.stockReceived = lines;
  pr.stockReceivedAt = new Date().toISOString();
};

const findPR = (db: DB, id: string, user: Actor) => {
  const pr = db.purchaseRequests.find((p) => p.id === id);
  if (!pr) throw new ApiError(404, 'Purchase request not found');
  if (user.role === 'doctor' && pr.doctor?.id !== user.id)
    throw new ApiError(403, 'This purchase request belongs to another doctor');
  if (user.role === 'vendor' && pr.vendor?.id !== user.id) throw new ApiError(403, 'This order was not sent to you');
  return pr;
};
// The old bill, written when an order is sent: every line at the inventory's
// purchase cost (per box on a box line); a new medicine has no price yet.
const orderBillOf = (db: DB, items: PurchaseRequest['items'], by: { id: string; name: string }, at = new Date().toISOString()) => {
  const lines = items.map((l) => {
    const c = l.newMedicine ? undefined : db.medicines.find((m) => m.id === l.medicineId)?.purchaseCost;
    const unitPrice = c == null ? null : round2(c * lineSize(l));
    return {
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      quantity: l.quantity,
      ...(lineSize(l) > 1 ? { packSize: l.packSize } : {}),
      unitPrice,
      amount: unitPrice == null ? null : round2(unitPrice * l.quantity),
    };
  });
  return { items: lines, total: round2(lines.reduce((s, x) => s + (x.amount ?? 0), 0)), at, by };
};

// What a vendor sees: the order, not whose prescriptions it came from.
const forVendor = (pr: PurchaseRequest, db?: DB) => ({
  id: pr.id,
  requestNo: pr.requestNo,
  status: pr.status,
  vendor: pr.vendor,
  note: pr.note,
  // lastPrice: the old bill's price (orders sent before it: today's cost).
  items: pr.items.map(({ soldQty: _s, ...l }) => {
    const sent = pr.orderBill?.items.find((x) => x.medicineId === l.medicineId);
    if (sent) return { ...l, lastPrice: sent.unitPrice ?? 0 };
    return db ? { ...l, lastPrice: round2((db.medicines.find((m) => m.id === l.medicineId)?.purchaseCost ?? 0) * lineSize(l)) } : l;
  }),
  orderBill: pr.orderBill ?? null,
  history: pr.history.filter((h) => h.status !== 'pending'),
  orderedAt: pr.history.find((h) => h.status === 'ordered')?.at ?? null,
  bill: pr.bill ?? null,
  payment: pr.payment ?? null,
  createdAt: pr.createdAt,
  updatedAt: pr.updatedAt,
});
// Doctors see what is bought, not what the pharmacy pays for it.
const forDoctor = ({ bill: _b, orderBill: _o, payment: _p, priceUpdates: _u, plannedVendor: _v, ...pr }: PurchaseRequest) => ({ ...pr, source: sourceOf(pr as PurchaseRequest) });
const showPR = (pr: PurchaseRequest, user: Actor) =>
  user.role === 'vendor' ? forVendor(pr) : user.role === 'doctor' ? forDoctor(pr) : { ...pr, source: sourceOf(pr) };
const PR_READ: UserRole[] = ['admin', 'doctor', 'vendor'];
const isOpenPR = (s: string) => ['pending', 'approved', 'ordered', 'accepted', 'dispatched'].includes(s);

route('get', 'purchase-requests/doctors', ADMIN_ONLY, ({ db }) => {
  const lm = subMonths(new Date(), 1);
  const from = format(startOfMonth(lm), 'yyyy-MM-dd');
  const to = format(endOfMonth(lm), 'yyyy-MM-dd');
  return db.users
    .filter((u) => u.role === 'doctor' && u.isActive)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((u) => {
      const sales = db.sales.filter((s) => {
        const day = localDay(s.createdAt);
        return s.doctor?.id === u.id && day >= from && day <= to;
      });
      const mine = db.purchaseRequests
        .filter((p) => p.doctor?.id === u.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        doctor: { id: u.id, name: u.name, email: u.email },
        lastMonth: {
          from,
          to,
          units: sales.reduce((n, s) => n + s.items.reduce((x, l) => x + l.quantity - (l.returnedQty ?? 0), 0), 0),
          medicines: new Set(sales.flatMap((s) => s.items.map((l) => l.medicineId))).size,
          sales: sales.length,
        },
        openRequests: mine.filter((p) => isOpenPR(p.status)).length,
        lastRequest: mine[0] ? { at: mine[0].createdAt, requestNo: mine[0].requestNo } : null,
      };
    });
});

route('get', 'purchase-requests', PR_READ, ({ db, query, user }) => {
  const isVendor = user.role === 'vendor';
  const doctorId = user.role === 'doctor' ? user.id : isVendor ? '' : query.get('doctorId') ?? '';
  const vendorId = isVendor ? user.id : user.role === 'doctor' ? '' : query.get('vendorId') ?? '';
  const status = query.get('status') ?? '';
  const search = query.get('search') ?? '';
  const staffView = user.role === 'admin';
  const source = staffView ? query.get('source') ?? '' : '';
  const payment = staffView ? query.get('payment') ?? '' : '';
  if (source && source !== 'staff' && source !== 'doctor') throw new ApiError(422, 'Unknown source');
  const list = db.purchaseRequests
    .filter((p) => !source || sourceOf(p) === source)
    .filter((p) => !payment || p.payment?.status === payment)
    .filter((p) => !doctorId || p.doctor?.id === doctorId)
    .filter((p) => !vendorId || p.vendor?.id === vendorId)
    .filter((p) => !status || p.status === status)
    .filter((p) =>
      matches(search, p.requestNo, ...(isVendor ? [] : [p.doctor?.name, p.vendor?.name]), ...p.items.flatMap((i) => [i.medicineName, i.company])),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return list.map((p) => showPR(p, user));
});

route('get', 'purchase-requests/:id', PR_READ, ({ db, params, user }) => {
  const pr = findPR(db, params.id, user);
  return user.role === 'vendor' ? forVendor(pr, db) : showPR(pr, user);
});

const medKey = (name: string, company: string, strength?: string) =>
  [name, company, strength ?? ''].map((s) => s.trim().toLowerCase()).join('|');
const findVendorUser = (db: DB, vendorId: unknown) => {
  if (!vendorId) throw new ApiError(422, 'Vendor is required');
  const v = db.users.find((u) => u.id === vendorId && u.role === 'vendor');
  if (!v) throw new ApiError(404, 'Vendor not found');
  if (!v.isActive) throw new ApiError(422, `${v.name}'s account is disabled`);
  return v;
};

const byCompany = (items: PurchaseRequest['items']) =>
  [...items].sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));

// The lines of an order made by hand, checked, in the order given.
function manualItems(db: DB, inputIn: unknown): PurchaseRequest['items'] {
  const input: any[] = Array.isArray(inputIn) ? inputIn : [];
  if (input.length === 0) throw new ApiError(422, 'Add at least one medicine');
  const seen = new Set<string>();
  return input.map((it) => {
    if (it?.newMedicine) {
      const nm = it.newMedicine;
      const name = required(nm.name, 'New medicine name');
      const dosageForm = String(nm.dosageForm ?? '').trim();
      if (dosageForm && !DOSAGE_FORMS.includes(dosageForm as never)) throw new ApiError(422, 'Unknown dosage form');
      const { packSize: newPackSize } = readPack({ packSize: nm.packSize });
      const line = {
        medicineId: uid('m'),
        medicineName: name,
        company: required(nm.company, `Company of ${name}`),
        formula: required(nm.formula, `Formula of ${name}`),
        strength: String(nm.strength ?? '').trim(),
        dosageForm: (dosageForm || undefined) as PurchaseRequest['items'][number]['dosageForm'],
        soldQty: 0,
        quantity: positiveInt(it.quantity, `Quantity for ${name}`),
        ...packOfLine(it.unit, { packSize: newPackSize }, name),
        ...(newPackSize ? { newPackSize } : {}),
        newMedicine: true,
      };
      const k = medKey(line.medicineName, line.company, line.strength);
      if (seen.has(k)) throw new ApiError(422, `${line.medicineName} is listed twice`);
      seen.add(k);
      const dup = db.medicines.find((m) => medKey(m.name, m.company, m.strength) === k);
      if (dup) throw new ApiError(409, `${[dup.name, dup.strength].filter(Boolean).join(' ')} by ${dup.company} is already in the inventory: pick it from the list`);
      return line;
    }
    if (seen.has(it?.medicineId)) throw new ApiError(422, 'The same medicine is listed twice');
    seen.add(it?.medicineId);
    const m = findMedicine(db, it?.medicineId);
    return {
      medicineId: m.id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      soldQty: 0,
      quantity: positiveInt(it.quantity, `Quantity for ${m.name}`),
      ...packOfLine(it.unit, m, m.name),
    };
  });
}

// The lines of a request made from a doctor's sales, checked, in the order given.
function doctorItems(db: DB, inputIn: unknown): PurchaseRequest['items'] {
  const input: any[] = Array.isArray(inputIn) ? inputIn : [];
  if (input.length === 0) throw new ApiError(422, 'Select at least one medicine');
  const seen = new Set<string>();
  return input.map((it) => {
    if (seen.has(it?.medicineId)) throw new ApiError(422, 'The same medicine is listed twice');
    seen.add(it?.medicineId);
    const m = findMedicine(db, it?.medicineId);
    const sold = Number(it.soldQty);
    return {
      medicineId: m.id,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      soldQty: Number.isInteger(sold) && sold > 0 ? sold : 0,
      quantity: positiveInt(it.quantity, `Quantity for ${m.name}`),
      ...packOfLine(it.unit, m, m.name),
    };
  });
}

function doctorPeriod(db: DB, body: any, user: Actor) {
  const doctorId = user.role === 'doctor' ? user.id : body.doctorId;
  const d = db.users.find((u) => u.id === doctorId && u.role === 'doctor');
  if (!d) throw new ApiError(404, 'Doctor not found');
  const from = validDate(body.from, 'From');
  const to = validDate(body.to, 'To');
  if (from > to) throw new ApiError(422, 'From date must be before To date');
  return { d, from, to };
}

function createManualOrder(db: DB, body: any, user: Actor) {
  const v = findVendorUser(db, body.vendorId);
  const items = byCompany(manualItems(db, body.items));
  const by = { id: user.id, name: user.name };
  const now = new Date().toISOString();
  db.counters.purchaseRequest += 1;
  const pr: PurchaseRequest = {
    id: uid('pr'),
    requestNo: `PR-${pad(db.counters.purchaseRequest)}`,
    createdAt: now,
    updatedAt: now,
    doctor: null,
    period: null,
    items,
    note: String(body.note ?? '').trim(),
    status: 'ordered',
    source: 'staff',
    vendor: { id: v.id, name: v.name },
    orderBill: orderBillOf(db, items, by, now),
    createdBy: by,
    history: [{ status: 'ordered', at: now, by }],
  };
  db.purchaseRequests.push(pr);
  markProcessed(db, body.clientRequestId, pr.id);
  return showPR(pr, user);
}

// Doctors may request too, only in their own name.
route('post', 'purchase-requests', ADMIN_DOCTOR, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) {
    const old = db.purchaseRequests.find((p) => p.id === prev);
    return old && showPR(old, user);
  }
  // The admin's own order (no doctor): picked or new medicines, straight to a vendor.
  if (user.role !== 'doctor' && !body.doctorId) return createManualOrder(db, body, user);
  const { d, from, to } = doctorPeriod(db, body, user);
  const items = byCompany(doctorItems(db, body.items));
  const by = { id: user.id, name: user.name };
  const now = new Date().toISOString();
  db.counters.purchaseRequest += 1;
  const pr: PurchaseRequest = {
    id: uid('pr'),
    requestNo: `PR-${pad(db.counters.purchaseRequest)}`,
    createdAt: now,
    updatedAt: now,
    doctor: { id: d.id, name: d.name },
    period: { from, to },
    items,
    note: String(body.note ?? '').trim(),
    status: 'pending',
    source: user.role === 'doctor' ? 'doctor' : 'staff',
    createdBy: by,
    history: [{ status: 'pending', at: now, by }],
  };
  db.purchaseRequests.push(pr);
  markProcessed(db, body.clientRequestId, pr.id);
  return showPR(pr, user);
});

// Each line with its own vendor: one request per vendor (see the API).
route('post', 'purchase-requests/split', ADMIN_ONLY, ({ db, body, user }) => {
  const fromDoctor = !!body.doctorId;
  const input: any[] = Array.isArray(body.items) ? body.items : [];
  if (input.length === 0) throw new ApiError(422, 'Add at least one medicine');
  const vendorOf = input.map((it) => String(it?.vendorId ?? '').trim());
  if (!fromDoctor && vendorOf.some((v) => !v)) throw new ApiError(422, 'Choose a vendor for every medicine');
  const vendors = new Map([...new Set(vendorOf.filter(Boolean))].map((v) => [v, findVendorUser(db, v)]));
  const period = fromDoctor ? doctorPeriod(db, body, user) : null;
  const all = fromDoctor ? doctorItems(db, input) : manualItems(db, input);
  const groups = new Map<string, PurchaseRequest['items']>();
  all.forEach((line, i) => groups.set(vendorOf[i], [...(groups.get(vendorOf[i]) ?? []), line]));
  const by = { id: user.id, name: user.name };
  const note = String(body.note ?? '').trim();
  const made: PurchaseRequest[] = [];
  for (const [v, lines] of groups) {
    const key = body.clientRequestId ? `${body.clientRequestId}#${v || 'none'}` : '';
    const prev = alreadyProcessed(db, key);
    const old = prev && db.purchaseRequests.find((p) => p.id === prev);
    if (old) {
      made.push(old);
      continue;
    }
    const vendor = v ? vendors.get(v)! : null;
    const items = byCompany(lines);
    const now = new Date().toISOString();
    db.counters.purchaseRequest += 1;
    const base = { id: uid('pr'), requestNo: `PR-${pad(db.counters.purchaseRequest)}`, createdAt: now, updatedAt: now, items, note, source: 'staff' as const, createdBy: by };
    const pr: PurchaseRequest = period
      ? {
          ...base,
          doctor: { id: period.d.id, name: period.d.name },
          period: { from: period.from, to: period.to },
          status: 'pending',
          ...(vendor ? { plannedVendor: { id: vendor.id, name: vendor.name } } : {}),
          history: [{ status: 'pending', at: now, by }],
        }
      : {
          ...base,
          doctor: null,
          period: null,
          status: 'ordered',
          vendor: { id: vendor!.id, name: vendor!.name },
          orderBill: orderBillOf(db, items, by, now),
          history: [{ status: 'ordered', at: now, by }],
        };
    db.purchaseRequests.push(pr);
    markProcessed(db, key, pr.id);
    made.push(pr);
  }
  return made.map((p) => showPR(p, user));
});

route('put', 'purchase-requests/:id/status', ['admin', 'vendor'], ({ db, params, body, user }) => {
  const pr = findPR(db, params.id, user);
  const status = body.status;
  if (!PR_STATUSES.includes(status)) throw new ApiError(422, 'Unknown status');
  const source = sourceOf(pr);
  if (user.role === 'vendor') {
    if (status !== 'accepted' && status !== 'dispatched')
      throw new ApiError(403, 'A vendor can only accept an order sent to them, then dispatch it');
  } else if (status === 'accepted' || status === 'dispatched') throw new ApiError(403, 'Only the vendor accepts and dispatches an order');
  if (!(PR_NEXT[source][pr.status] ?? []).includes(status))
    throw new ApiError(409, `A ${pr.status} ${source === 'doctor' ? "doctor's request" : 'vendor order'} cannot be marked ${status}`);
  if (status === 'ordered') {
    // The vendor it was made for, unless the admin picks another.
    const v = findVendorUser(db, body.vendorId || pr.plannedVendor?.id);
    pr.vendor = { id: v.id, name: v.name };
    pr.orderBill = orderBillOf(db, pr.items, { id: user.id, name: user.name });
  }
  // Dispatching brings the vendor's bill: a price above 0 for every line.
  let bill: PurchaseRequest['bill'] = null;
  if (status === 'dispatched') {
    const input: any[] = Array.isArray(body.bill) ? body.bill : [];
    if (input.length === 0) throw new ApiError(422, 'Enter the bill: a price for every medicine');
    const byId = new Map<string, any>();
    for (const p of input) {
      if (byId.has(p?.medicineId)) throw new ApiError(422, 'The same medicine is listed twice');
      byId.set(p?.medicineId, p);
    }
    // A line the vendor cannot supply: { medicineId, rejected: true, reason? }.
    const rejected: RejectedLine[] = [];
    const priced = pr.items.map((l) => {
      const p = byId.get(l.medicineId);
      if (!p) throw new ApiError(422, `Enter a price for ${l.medicineName}`);
      byId.delete(l.medicineId);
      if (p.rejected === true) {
        const reason = String(p.reason ?? '').trim();
        if (reason.length > 120) throw new ApiError(422, `Reason for ${l.medicineName} is too long (at most 120 characters)`);
        rejected.push({
          medicineId: l.medicineId,
          medicineName: l.medicineName,
          company: l.company,
          quantity: l.quantity,
          ...(lineSize(l) > 1 ? { packSize: l.packSize } : {}),
          reason,
        });
        return null;
      }
      const unitPrice = round2(Number(p.unitPrice));
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new ApiError(422, `Price of ${l.medicineName} must be more than 0`);
      return {
        medicineId: l.medicineId,
        medicineName: l.medicineName,
        quantity: l.quantity,
        ...(lineSize(l) > 1 ? { packSize: l.packSize } : {}),
        unitPrice,
        amount: round2(unitPrice * l.quantity),
      };
    });
    if (byId.size) throw new ApiError(422, 'That medicine is not on this order');
    const items = priced.filter((x): x is NonNullable<typeof x> => x !== null);
    if (items.length === 0)
      throw new ApiError(422, 'Every medicine is rejected: keep at least one on the bill, or ask the pharmacy to cancel the order');
    bill = { items, rejected, total: round2(items.reduce((n, x) => n + x.amount, 0)), at: new Date().toISOString(), by: { id: user.id, name: user.name } };
  }
  if (status === 'received' && source === 'staff' && !pr.bill) throw new ApiError(409, 'This order has no bill from the vendor yet');
  // Receiving a vendor order: the bill's prices become the purchase cost; new
  // sale prices may come with it (checked before anything changes).
  // packPrice: box sale price; null or '' = units per box x sale price; left out = unchanged.
  type PriceIn = { medicineId: string; purchaseCost?: number; salePrice?: number; packPrice?: number | null | '' };
  const inPrices: PriceIn[] = status === 'received' && source === 'staff' && Array.isArray(body.prices) ? body.prices : [];
  const seen = new Set<string>();
  for (const p of inPrices) {
    const line = pr.items.find((l) => l.medicineId === p.medicineId);
    if (!line) throw new ApiError(422, 'That medicine is not on this purchase request');
    if (seen.has(p.medicineId)) throw new ApiError(422, 'The same medicine is listed twice');
    seen.add(p.medicineId);
    for (const [k, label] of [['purchaseCost', 'Purchase cost'], ['salePrice', 'Sale price']] as const)
      if (p[k] != null && (!Number.isFinite(Number(p[k])) || Number(p[k]) < 0))
        throw new ApiError(422, `${label} of ${line.medicineName} must be 0 or more`);
    if ('packPrice' in p && p.packPrice !== null && p.packPrice !== '' && !(Number(p.packPrice) > 0))
      throw new ApiError(422, `Box sale price of ${line.medicineName} must be more than 0`);
  }
  const packIn = (id: string): number | null | undefined => {
    const p = inPrices.find((x) => x.medicineId === id);
    if (!p || !('packPrice' in p)) return undefined;
    return p.packPrice === null || p.packPrice === '' ? null : round2(Number(p.packPrice));
  };
  const prices: PriceIn[] =
    status === 'received' && source === 'staff'
      ? pr.bill!.items.map((l) => ({
          medicineId: l.medicineId,
          // Per unit: the bill's price is per box on a line ordered by the box.
          purchaseCost: round4(l.unitPrice / lineSize(l)),
          salePrice: inPrices.find((p) => p.medicineId === l.medicineId)?.salePrice,
        }))
      : [];
  // A medicine whose cost changed on the bill needs a new sale price too.
  const missing = prices
    .map((p) => ({ p, m: db.medicines.find((x) => x.id === p.medicineId) }))
    .filter(({ p, m }) => m && p.purchaseCost !== m.purchaseCost && (p.salePrice == null || round2(Number(p.salePrice)) === m.salePrice))
    .map(({ m }) => m!.name);
  if (missing.length) throw new ApiError(422, `Set a new sale price for ${missing.join(', ')}: the cost changed on the bill`);
  // New medicines join the inventory now, so they need a sale price.
  // Only what is on the bill arrives: a rejected line is left out.
  const fresh =
    status === 'received' && source === 'staff'
      ? pr.items.filter((l) => l.newMedicine && pr.bill!.items.some((b) => b.medicineId === l.medicineId) && !db.medicines.some((m) => m.id === l.medicineId))
      : [];
  const unpriced = fresh.filter((l) => !(Number(prices.find((p) => p.medicineId === l.medicineId)?.salePrice) > 0)).map((l) => l.medicineName);
  if (unpriced.length) throw new ApiError(422, `Set a sale price for the new medicine(s) ${unpriced.join(', ')}`);
  const taken = db.medicines.find((m) => fresh.some((l) => medKey(l.medicineName, l.company, l.strength) === medKey(m.name, m.company, m.strength)));
  if (taken) throw new ApiError(409, `${taken.name} by ${taken.company} was added to the inventory after this order was made. Remove it there or rename it, then receive again.`);
  const stockIn = status === 'received' && source === 'staff' ? readStockIn(pr, body.stock) : null;
  const now = new Date().toISOString();
  pr.status = status;
  pr.source = source;
  pr.updatedAt = now;
  pr.history.push({ status, at: now, by: { id: user.id, name: user.name } });
  if (bill) pr.bill = bill;
  if (status === 'received' && source === 'staff')
    pr.payment = body.paid === true ? { status: 'paid', paidAt: now, paidBy: { id: user.id, name: user.name } } : { status: 'pending' };
  const done: NonNullable<PurchaseRequest['priceUpdates']> = [];
  for (const p of prices) {
    const m = db.medicines.find((x) => x.id === p.medicineId);
    if (!m) {
      // A new medicine on the order: added with the bill's cost and its sale price.
      const line = fresh.find((l) => l.medicineId === p.medicineId);
      if (!line) continue;
      const purchaseCost = round4(Number(p.purchaseCost));
      const salePrice = round2(Number(p.salePrice));
      const newPack = line.newPackSize ?? 0;
      const packPrice = newPack ? (packIn(line.medicineId) ?? null) : null;
      db.medicines.push({
        id: line.medicineId,
        name: line.medicineName,
        brandName: '',
        company: line.company,
        formula: line.formula,
        strength: line.strength ?? '',
        dosageForm: line.dosageForm,
        purchaseCost,
        salePrice,
        packSize: newPack,
        packPrice,
        minStock: 0,
        batches: [],
        priceHistory: [{ changedAt: now, changedBy: user.name, purchaseCost, salePrice, ...(packPrice != null ? { packPrice } : {}) }],
        createdAt: now,
        updatedAt: now,
      } as MedicineRecord);
      done.push({
        medicineId: line.medicineId,
        medicineName: line.medicineName,
        oldPurchaseCost: 0,
        purchaseCost,
        oldSalePrice: 0,
        salePrice,
        ...(packPrice != null ? { packPrice } : {}),
        stockUpdated: 0,
        added: true,
      });
      continue;
    }
    const purchaseCost = p.purchaseCost == null ? m.purchaseCost : round4(Number(p.purchaseCost));
    const salePrice = p.salePrice == null ? m.salePrice : round2(Number(p.salePrice));
    // A box price only means something on a medicine with a box size.
    const oldPack = m.packPrice ?? null;
    const asked = packIn(m.id);
    const newPack = asked === undefined || !hasPack(m) ? oldPack : asked;
    if (purchaseCost === m.purchaseCost && salePrice === m.salePrice && newPack === oldPack) continue;
    const change: NonNullable<PurchaseRequest['priceUpdates']>[number] = {
      medicineId: m.id,
      medicineName: m.name,
      oldPurchaseCost: m.purchaseCost,
      purchaseCost,
      oldSalePrice: m.salePrice,
      salePrice,
      ...(newPack !== oldPack
        ? { ...(oldPack != null ? { oldPackPrice: oldPack } : {}), ...(newPack != null ? { packPrice: newPack } : {}) }
        : {}),
      stockUpdated: 0,
    };
    if (body.updateStock === true && purchaseCost !== m.purchaseCost)
      for (const b of m.batches)
        if (b.quantity > 0) {
          b.purchaseCost = purchaseCost;
          change.stockUpdated += b.quantity;
        }
    Object.assign(m, { purchaseCost, salePrice, packPrice: newPack, updatedAt: now });
    m.priceHistory.push({ changedAt: now, changedBy: user.name, purchaseCost, salePrice, ...(newPack != null ? { packPrice: newPack } : {}) });
    done.push(change);
  }
  if (done.length) pr.priceUpdates = done;
  // The bill is what this vendor charges now: their price list follows it.
  if (pr.vendor) for (const p of prices) learnPrice(db, pr.vendor.id, p.medicineId, p.purchaseCost!, user);
  // Stock goes in after the prices, so new medicines exist by then.
  if (stockIn) addStockIn(db, pr, stockIn, user);
  return showPR(pr, user);
});

// A vendor order received before receiving added stock: put it in once.
route('post', 'purchase-requests/:id/stock', ADMIN_ONLY, ({ db, params, body, user }) => {
  const pr = findPR(db, params.id, user);
  if (sourceOf(pr) !== 'staff' || pr.status !== 'received' || !pr.bill)
    throw new ApiError(409, 'Only a received vendor order can be added to stock');
  if (pr.stockReceived?.length) throw new ApiError(409, `${pr.requestNo} is already in the stock`);
  addStockIn(db, pr, readStockIn(pr, body.stock), user);
  pr.updatedAt = new Date().toISOString();
  return showPR(pr, user);
});

// A received vendor order whose bill was left unpaid.
route('put', 'purchase-requests/:id/payment', ADMIN_ONLY, ({ db, params, body, user }) => {
  const pr = findPR(db, params.id, user);
  if (body.paid !== true) throw new ApiError(422, 'Send paid: true to mark the bill paid');
  if (pr.status !== 'received' || !pr.payment) throw new ApiError(409, 'Only a received vendor order has a bill to pay');
  if (pr.payment.status === 'paid') throw new ApiError(409, `${pr.requestNo} is already paid`);
  const now = new Date().toISOString();
  pr.payment = { status: 'paid', paidAt: now, paidBy: { id: user.id, name: user.name } };
  pr.updatedAt = now;
  return showPR(pr, user);
});

// --- Dashboard ------------------------------------------------------------

// --- Cash drawer --------------------------------------------------------------
// One session per shift. expected = opening + cash sales - refunds + in - out,
// with sales and refunds read by time while it was open.
const drawerSummary = (db: DB, s: DrawerSession): DrawerSummary => {
  if (counterOfShift(s) === 'bill') {
    // A bill counter: the bills it sent and what became of them.
    const list = bills(db).filter((b) => b.shiftId === s.id);
    const count = (st: Bill['status']) => list.filter((b) => b.status === st).length;
    return {
      salesCount: 0,
      salesTotal: 0,
      cashSalesTotal: 0,
      byMethod: {},
      refundsCount: 0,
      refundsTotal: 0,
      cashIn: 0,
      cashOut: 0,
      expectedCash: 0,
      billsCount: list.length,
      billsTotal: round2(list.filter((b) => b.status !== 'cancelled').reduce((n, b) => n + b.total, 0)),
      billsPaid: count('paid'),
      billsPending: count('pending'),
      billsCancelled: count('cancelled'),
    };
  }
  const from = s.openedAt;
  const to = s.closedAt ?? new Date().toISOString();
  const sales = db.sales.filter((x) => x.createdAt >= from && x.createdAt <= to);
  const refunds = db.sales.flatMap((x) => x.returns ?? []).filter((r) => r.at >= from && r.at <= to);
  const salesTotal = round2(sales.reduce((n, x) => n + x.grandTotal, 0));
  // Card, wallet and bank payments do not go into the drawer.
  const byMethod: Partial<Record<PaymentMethod, number>> = {};
  for (const x of sales) byMethod[methodOf(x.payment)] = round2((byMethod[methodOf(x.payment)] ?? 0) + x.grandTotal);
  const cashSalesTotal = byMethod.cash ?? 0;
  const refundsTotal = round2(refunds.reduce((n, r) => n + r.refund, 0));
  const cashIn = round2(s.moves.filter((m) => m.type === 'in').reduce((n, m) => n + m.amount, 0));
  const cashOut = round2(s.moves.filter((m) => m.type === 'out').reduce((n, m) => n + m.amount, 0));
  return {
    salesCount: sales.length,
    salesTotal,
    cashSalesTotal,
    byMethod,
    refundsCount: refunds.length,
    refundsTotal,
    cashIn,
    cashOut,
    expectedCash: round2(s.openingCash + cashSalesTotal - refundsTotal + cashIn - cashOut),
  };
};
const drawers = (db: DB) => (db.drawers ??= []);
const bills = (db: DB) => (db.bills ??= []);
// Shifts from before counters have none: they were cash counters.
const counterOfShift = (s: DrawerSession): Counter => s.counter ?? 'cash';
const COUNTER_NAME: Record<Counter, string> = { cash: 'cash counter', bill: 'bill counter' };
const ownShift = (db: DB, user: Actor) => drawers(db).find((s) => s.status === 'open' && s.openedBy.id === user.id);
const cashShift = (db: DB) => drawers(db).find((s) => s.status === 'open' && counterOfShift(s) === 'cash');
const drawerView = (db: DB, s: DrawerSession) => ({
  ...s,
  counter: counterOfShift(s),
  summary: s.status === 'open' ? drawerSummary(db, s) : s.summary,
});
const SHIFT_NAME: Record<Shift, string> = { morning: 'morning', evening: 'evening' };
const describeShift = (s: DrawerSession) =>
  `${s.openedBy.name}'s ${SHIFT_NAME[s.shift]} shift (${COUNTER_NAME[counterOfShift(s)]})`;
// The shift the user works under: their own, or for an admin the cash counter.
const requireShift = (db: DB, user: Actor) => {
  const own = ownShift(db, user);
  if (own) return own;
  const cash = user.role === 'admin' ? cashShift(db) : undefined;
  if (cash) return cash;
  throw new ApiError(409, 'Start a shift first (POS → Start shift)');
};
// Money is taken at the cash counter: a pharmacist on it, or an admin.
const requireCashShift = (db: DB, user: Actor) => {
  const own = ownShift(db, user);
  if (own && counterOfShift(own) === 'cash') return own;
  if (own) throw new ApiError(409, 'You are on the bill counter: send the bill to the cash counter, where it is paid');
  const cash = cashShift(db);
  if (cash && user.role === 'admin') return cash;
  if (cash) throw new ApiError(409, `${describeShift(cash)} is open. Start a bill counter shift, or wait until it is closed.`);
  throw new ApiError(409, 'Start a shift first (POS → Start shift)');
};
const requireBillShift = (db: DB, user: Actor) => {
  const own = ownShift(db, user);
  if (own && counterOfShift(own) === 'bill') return own;
  if (own) throw new ApiError(409, 'You are on the cash counter: take the payment here instead of sending a bill');
  throw new ApiError(409, 'Start a bill counter shift first (POS → Start shift)');
};
const drawerAmount = (v: any, label: string) => {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n) || n < 0) throw new ApiError(422, `${label} must be 0 or more`);
  return round2(n);
};

// --- Bill text (backend settingsController) ---
const RECEIPT_LIMITS: [keyof ReceiptSettings, string, number][] = [
  ['name', 'Shop name', 40],
  ['address', 'Address', 150],
  ['phone', 'Phone', 60],
  ['licence', 'Licence line', 80],
  ['footer', 'Thank-you line', 80],
  ['footerNote', 'Note line', 120],
];
route('get', 'settings/receipt', ADMIN, ({ db }) => ({
  ...RECEIPT_DEFAULTS,
  updatedAt: null,
  updatedBy: null,
  ...(db.receipt ?? {}),
  layout: db.receipt?.layout ? normalizeLayout(db.receipt.layout) : DEFAULT_BILL_LAYOUT,
}));
route('put', 'settings/receipt', ADMIN_ONLY, ({ db, body, user }) => {
  const value: Record<string, unknown> = {};
  for (const [key, label, max] of RECEIPT_LIMITS) {
    const v = typeof body[key] === 'string' ? body[key].trim() : '';
    if (v.length > max) throw new ApiError(422, `${label} can be at most ${max} characters`);
    value[key] = v;
  }
  if (!value.name) throw new ApiError(422, 'Shop name is required');
  value.showBatch = body.showBatch !== false;
  // logo: a PNG / JPEG / WebP data URL, '' to remove it, left out to keep it.
  if (body.logo === undefined || body.logo === null) value.logo = db.receipt?.logo ?? '';
  else {
    const logo = typeof body.logo === 'string' ? body.logo.trim() : '';
    if (logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo))
      throw new ApiError(422, 'The logo must be a PNG, JPEG or WebP picture');
    if (logo.length > 300 * 1024) throw new ApiError(422, 'The logo picture is too large (at most 300 KB)');
    value.logo = logo;
  }
  // layout: rows of fields and the table's columns; left out = kept.
  if (body.layout === undefined || body.layout === null) value.layout = normalizeLayout(db.receipt?.layout);
  else if (typeof body.layout !== 'object' || !Array.isArray(body.layout.rows))
    throw new ApiError(422, 'The bill layout is not valid');
  else value.layout = normalizeLayout(body.layout);
  if (!given(body.maxDiscountPercent)) {
    value.maxDiscountPercent = db.receipt?.maxDiscountPercent ?? RECEIPT_DEFAULTS.maxDiscountPercent;
  } else {
    const max = Number(body.maxDiscountPercent);
    if (!Number.isFinite(max) || max < 0 || max > 100)
      throw new ApiError(422, 'Highest discount must be between 0 and 100%');
    value.maxDiscountPercent = round2(max);
  }
  db.receipt = {
    ...(value as unknown as ReceiptSettings),
    updatedAt: new Date().toISOString(),
    updatedBy: { id: user.id, name: user.name },
  };
  return db.receipt;
});

route('get', 'drawer', ADMIN, ({ db, user }) => {
  const s = ownShift(db, user) ?? (user.role === 'admin' ? cashShift(db) : undefined);
  return s ? drawerView(db, s) : null;
});
route('get', 'drawer/open', ADMIN, ({ db }) =>
  drawers(db)
    .filter((s) => s.status === 'open')
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt))
    .map((s) => drawerView(db, s)),
);
route('get', 'drawer/history', ADMIN, ({ db, query }) => {
  const from = query.get('from');
  const to = query.get('to');
  return [...drawers(db)]
    .filter((s) => (!from || localDay(s.openedAt) >= from) && (!to || localDay(s.openedAt) <= to))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
    .slice(0, 100)
    .map((s) => drawerView(db, s));
});
route('post', 'drawer/open', ADMIN, ({ db, body, user }) => {
  if (body.shift !== 'morning' && body.shift !== 'evening')
    throw new ApiError(422, 'Choose the morning or the evening shift');
  const counter: Counter = body.counter || 'cash';
  if (counter !== 'cash' && counter !== 'bill') throw new ApiError(422, 'Choose the cash counter or the bill counter');
  const openingCash = counter === 'cash' ? drawerAmount(body.openingCash, 'Opening cash') : 0;
  const own = ownShift(db, user);
  if (own)
    throw new ApiError(409, `Your ${SHIFT_NAME[own.shift]} shift (${COUNTER_NAME[counterOfShift(own)]}) is still open. Close it first.`);
  const cash = counter === 'cash' ? cashShift(db) : undefined;
  if (cash)
    throw new ApiError(409, `${describeShift(cash)} is still open. Only one cash counter can be open: start a bill counter instead.`);
  const s: DrawerSession = {
    id: uid('dr'),
    status: 'open',
    shift: body.shift,
    counter,
    openedAt: new Date().toISOString(),
    openedBy: user,
    openingCash,
    moves: [],
    summary: { salesCount: 0, salesTotal: 0, refundsCount: 0, refundsTotal: 0, cashIn: 0, cashOut: 0, expectedCash: openingCash },
  };
  drawers(db).push(s);
  return drawerView(db, s);
});
route('post', 'drawer/moves', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return drawerView(db, drawers(db).find((s) => s.id === prev)!);
  if (body.type !== 'in' && body.type !== 'out') throw new ApiError(422, 'Choose cash in or cash out');
  const amount = drawerAmount(body.amount, 'Amount');
  if (amount <= 0) throw new ApiError(422, 'Amount must be more than 0');
  const note = String(body.note ?? '').trim();
  if (body.type === 'out' && !note) throw new ApiError(422, 'Say what the cash was taken out for');
  const s = requireCashShift(db, user);
  const { expectedCash } = drawerSummary(db, s);
  if (body.type === 'out' && amount > expectedCash)
    throw new ApiError(409, `Only Rs ${expectedCash.toFixed(2)} should be in the drawer`);
  s.moves.push({ at: new Date().toISOString(), by: user, type: body.type, amount, note: note || undefined });
  markProcessed(db, body.clientRequestId, s.id);
  return drawerView(db, s);
});
// The pharmacist's own shift; an admin closes the cash counter, or any open
// shift by id. A bill counter counts no cash.
route('post', 'drawer/close', ADMIN, ({ db, body, user }) => {
  let s: DrawerSession | undefined;
  if (body.id && user.role === 'admin') {
    s = drawers(db).find((x) => x.id === body.id && x.status === 'open');
    if (!s) throw new ApiError(409, 'That shift is not open');
  } else s = requireShift(db, user);
  const isCash = counterOfShift(s) === 'cash';
  const countedCash = isCash ? drawerAmount(body.countedCash, 'Counted cash') : undefined;
  s.closedAt = new Date().toISOString();
  s.summary = drawerSummary(db, s);
  Object.assign(s, {
    status: 'closed',
    counter: counterOfShift(s),
    closedBy: user,
    ...(isCash ? { countedCash, difference: round2(countedCash! - s.summary.expectedCash) } : {}),
    note: String(body.note ?? '').trim() || undefined,
  });
  return s;
});

// --- Bills: made at the bill counter, paid at the cash counter ----------------
route('get', 'bills', ADMIN, ({ db, query, user }) => {
  const status = query.get('status') ?? '';
  if (status && !['pending', 'paid', 'cancelled'].includes(status)) throw new ApiError(422, 'Unknown bill status');
  const mine = ['1', 'true'].includes(query.get('mine') ?? '');
  const from = query.get('from');
  const to = query.get('to') || from;
  const search = query.get('search') ?? '';
  return bills(db)
    .filter(
      (b) =>
        (!status || b.status === status) &&
        (!mine || b.createdBy.id === user.id) &&
        (!from || (localDay(b.createdAt) >= from && localDay(b.createdAt) <= to!)) &&
        matches(search, b.billNo, b.patient?.name, b.patient?.phone, b.createdBy.name),
    )
    // Pending bills wait in a queue: the oldest comes first.
    .sort((a, b) => (status === 'pending' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)))
    .slice(0, 200);
});
route('get', 'bills/:id', ADMIN, ({ db, params }) => {
  const b = bills(db).find((x) => x.id === params.id);
  if (!b) throw new ApiError(404, 'Bill not found');
  return b;
});
route('post', 'bills', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return bills(db).find((b) => b.id === prev);
  const shift = requireBillShift(db, user);
  if (!Array.isArray(body.items) || body.items.length === 0) throw new ApiError(422, 'Add at least one medicine');
  const merged = new Map<string, { loose: number; boxes: number }>();
  for (const it of body.items) {
    const loose = wholeOrZero(it?.quantity, 'Quantity');
    const boxes = wholeOrZero(it?.boxes, 'Boxes');
    if (loose + boxes === 0) throw new ApiError(422, 'Quantity must be a whole number greater than 0');
    const p = merged.get(it.medicineId) ?? { loose: 0, boxes: 0 };
    merged.set(it.medicineId, { loose: p.loose + loose, boxes: p.boxes + boxes });
  }
  const patient = body.patientId ? patientRef(findPatient(db, body.patientId)) : null;
  let doctor: { id: string; name: string } | null = null;
  if (body.doctorId) {
    const d = db.users.find((u) => u.id === body.doctorId && u.role === 'doctor');
    if (!d) throw new ApiError(404, 'Doctor not found');
    if (!d.isActive) throw new ApiError(422, `${d.name}'s account is disabled`);
    doctor = { id: d.id, name: d.name };
  }
  const items: Bill['items'] = [];
  for (const [medicineId, want] of merged) {
    const m = withStock(findMedicine(db, medicineId));
    if (want.boxes && !hasPack(m)) throw new ApiError(422, `${m.name} is not sold by the box`);
    const qty = want.boxes * (m.packSize ?? 0) + want.loose;
    if (qty > m.availableQty)
      throw new ApiError(
        409,
        m.availableQty === 0
          ? `${m.name} is out of stock`
          : `Only ${m.availableQty} unit(s) of ${m.name} available${hasPack(m) ? ` (${packTextOf(m.availableQty, m.packSize!)})` : ''}, ${qty} requested`,
      );
    const boxPrice = want.boxes ? boxPriceOf(m)! : undefined;
    items.push({
      medicineId,
      medicineName: m.name,
      company: m.company,
      formula: m.formula,
      strength: m.strength,
      dosageForm: m.dosageForm,
      quantity: want.loose,
      boxes: want.boxes,
      ...(want.boxes ? { packSize: m.packSize, boxPrice } : {}),
      unitPrice: m.salePrice,
      lineTotal: round2(m.salePrice * want.loose + (want.boxes ? want.boxes * boxPrice! : 0)),
    });
  }
  const subTotal = round2(items.reduce((n, l) => n + l.lineTotal, 0));
  const off = readDiscount(db, { discountPercent: body.discountPercent }, subTotal);
  db.counters.bill = (db.counters.bill ?? 0) + 1;
  const bill: Bill = {
    id: uid('bl'),
    billNo: `BILL-${pad(db.counters.bill)}`,
    status: 'pending',
    createdAt: new Date().toISOString(),
    createdBy: { id: user.id, name: user.name },
    shiftId: shift.id,
    patient,
    doctor,
    items,
    subTotal,
    ...(off.amount > 0 ? { discount: off.amount, discountPercent: off.percent } : {}),
    total: round2(subTotal - off.amount),
  };
  bills(db).push(bill);
  markProcessed(db, body.clientRequestId, bill.id);
  return bill;
});
route('post', 'bills/:id/cancel', ADMIN, ({ db, params, user }) => {
  const b = bills(db).find((x) => x.id === params.id);
  if (!b) throw new ApiError(404, 'Bill not found');
  const own = ownShift(db, user);
  if (b.createdBy.id !== user.id && user.role !== 'admin' && (!own || counterOfShift(own) !== 'cash'))
    throw new ApiError(403, 'Only the cash counter, an admin or whoever made the bill can cancel it');
  if (b.status !== 'pending') throw new ApiError(409, `${b.billNo} is already ${b.status}`);
  Object.assign(b, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: { id: user.id, name: user.name } });
  return b;
});

// Chart buckets, as on the backend: days up to a month, weeks up to 6 months, then
// months. A single day still shows the 7 days ending on it.
const dashBuckets = (from: string, to: string) => {
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  if (days === 1) from = format(subDays(parseISO(to), 6), 'yyyy-MM-dd');
  const span = days === 1 ? 7 : days;
  const unit: 'day' | 'week' | 'month' = span <= 31 ? 'day' : span <= 186 ? 'week' : 'month';
  const list: { date: string; to: string }[] = [];
  let cur = parseISO(from);
  const last = parseISO(to);
  while (cur <= last) {
    const next = unit === 'day' ? addDays(cur, 1) : unit === 'week' ? addDays(cur, 7) : startOfMonth(addMonths(cur, 1));
    list.push({ date: format(cur, 'yyyy-MM-dd'), to: format(subDays(next > last ? addDays(last, 1) : next, 1), 'yyyy-MM-dd') });
    cur = next;
  }
  return { unit, list };
};

// Admin dashboard: medicines vendors rejected on bills sent in the period.
function rejectedOf(db: DB, inPeriod: (d: string) => boolean): DashboardRejected {
  const orders = db.purchaseRequests
    .filter((p) => p.bill?.rejected?.length && inPeriod(p.bill.at))
    .sort((a, b) => b.bill!.at.localeCompare(a.bill!.at));
  const items = orders.flatMap((o) =>
    o.bill!.rejected!.map((r) => ({
      ...r,
      company: r.company ?? '',
      reason: r.reason ?? '',
      requestId: o.id,
      requestNo: o.requestNo,
      vendorId: o.vendor?.id ?? null,
      vendorName: o.vendor?.name ?? 'Vendor',
      at: o.bill!.at,
    })),
  );
  const byVendor = new Map<string, DashboardRejected['vendors'][number]>();
  for (const o of orders) {
    const key = o.vendor?.id ?? '';
    const v = byVendor.get(key) ?? { vendorId: key || null, vendorName: o.vendor?.name ?? 'Vendor', items: 0, orders: 0 };
    v.items += o.bill!.rejected!.length;
    v.orders += 1;
    byVendor.set(key, v);
  }
  const vendors = [...byVendor.values()].sort((a, b) => b.items - a.items || a.vendorName.localeCompare(b.vendorName));
  return { total: items.length, vendors, items };
}

route('get', 'dashboard/summary', ADMIN, ({ db, query, user }) => {
  const YMD = /^\d{4}-\d{2}-\d{2}$/;
  const date = query.get('date');
  let from = query.get('from') || date || today();
  let to = query.get('to') || date || from;
  if (!YMD.test(from) || !YMD.test(to)) throw new ApiError(422, 'Date is not valid');
  if (from > to) [from, to] = [to, from];
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  if (days > 731) throw new ApiError(422, 'Pick a period of at most two years');
  const t = today();
  const meds = db.medicines.map(withStock);
  const inPeriod = (d: string) => localDay(d) >= from && localDay(d) <= to;
  const sales = db.sales.filter((s) => inPeriod(s.createdAt)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const expired: ExpiryAlert[] = [];
  const nearExpiry: ExpiryAlert[] = [];
  for (const m of meds) {
    for (const b of m.batches) {
      if (b.quantity <= 0) continue;
      const daysLeft = daysBetween(t, b.expiryDate);
      const alert = {
        medicineId: m.id,
        medicineName: [m.name, m.strength].filter(Boolean).join(' '),
        company: m.company,
        batchNo: b.batchNo,
        expiryDate: b.expiryDate,
        quantity: b.quantity,
        daysLeft,
      };
      if (isExpired(b.expiryDate)) expired.push(alert);
      else if (daysLeft <= NEAR_EXPIRY_DAYS) nearExpiry.push(alert);
    }
  }

  // Refunds are counted on the day they were given, whatever day the sale was.
  const allRefunds = db.sales.flatMap((s) => s.returns ?? []);
  const periodRefunds = allRefunds.filter((r) => inPeriod(r.at));
  const chart = dashBuckets(from, to);
  const inBucket = (d: string, k: { date: string; to: string }) => localDay(d) >= k.date && localDay(d) <= k.to;
  const trend = chart.list.map((k) => {
    const kSales = db.sales.filter((s) => inBucket(s.createdAt, k));
    const refunded = allRefunds.filter((r) => inBucket(r.at, k)).reduce((s, r) => s + r.refund, 0);
    return { date: k.date, to: k.to, total: round2(kSales.reduce((s, x) => s + x.grandTotal, 0) - refunded), count: kSales.length };
  });

  return {
    date: to,
    from,
    to,
    days,
    salesTotal: round2(sales.reduce((s, x) => s + x.grandTotal, 0)),
    salesCount: sales.length,
    returnsTotal: round2(periodRefunds.reduce((s, r) => s + r.refund, 0)),
    returnsCount: periodRefunds.length,
    sales: sales.slice(0, 200),
    salesLimited: sales.length > 200,
    totalMedicines: meds.length,
    inStockMedicines: meds.filter((m) => m.availableQty > 0).length,
    outOfStockMedicines: meds.filter((m) => m.availableQty === 0).length,
    totalUnits: meds.reduce((s, m) => s + m.availableQty, 0),
    stockValue: round2(
      meds.reduce(
        (s, m) =>
          s +
          m.batches
            .filter((b) => b.quantity > 0 && !isExpired(b.expiryDate))
            .reduce((x, b) => x + b.quantity * b.purchaseCost, 0),
        0,
      ),
    ),
    lowStock: meds
      .filter((m) => m.isLowStock)
      .sort((a, b) => a.availableQty - b.availableQty),
    expired: expired.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    nearExpiry: nearExpiry.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
    pendingRequests: db.purchaseRequests.filter((p) => p.status === 'pending').length,
    orderedRequests: db.purchaseRequests.filter((p) => ['approved', 'ordered', 'accepted', 'dispatched'].includes(p.status)).length,
    ...(user.role === 'admin' ? { rejected: rejectedOf(db, inPeriod) } : {}),
    trend,
    trendUnit: chart.unit,
    last7Days: chart.unit === 'day' ? trend.slice(-7) : [],
  };
});

// ---------------------------------------------------------------------------
// Entry point used by services/config.ts
// ---------------------------------------------------------------------------

const respond = (status: number, body: any) =>
  status < 400 ? { status, data: body } : { response: { status, data: body } };

export const mockRequest = (
  url: string,
  method: string,
  body: any,
  token: string | null | undefined,
): Promise<any> =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        const [path, qs = ''] = url.replace(/^\/+/, '').split('?');
        const m = method.toLowerCase();
        let matched: { def: RouteDef; params: Record<string, string> } | null = null;
        let pathExists = false;
        for (const def of routes) {
          const hit = def.pattern.exec(path);
          if (!hit) continue;
          pathExists = true;
          if (def.method !== m) continue;
          const params: Record<string, string> = {};
          def.keys.forEach((k, i) => (params[k] = decodeURIComponent(hit[i + 1])));
          matched = { def, params };
          break;
        }
        if (!matched)
          throw new ApiError(pathExists ? 405 : 404, `No route for ${method.toUpperCase()} /${path}`);

        const db = getDB();
        let user: Actor | null = null;
        if (token?.startsWith('mock.')) {
          const u = db.users.find((x) => x.id === token.slice(5));
          if (u && u.isActive) user = { id: u.id, name: u.name, role: u.role };
        }
        if (matched.def.roles !== 'public') {
          if (!user) throw new ApiError(401, 'Session expired. Please sign in again.');
          if (!matched.def.roles.includes(user.role))
            throw new ApiError(403, 'You do not have access to this action');
        }

        const data = matched.def.handler({
          db,
          user: user as Actor,
          params: matched.params,
          query: new URLSearchParams(qs),
          body: body ?? {},
        });
        if (matched.def.writes) saveDB(db);
        resolve(respond(200, { success: true, data }));
      } catch (e: any) {
        const status = e instanceof ApiError ? e.status : 500;
        if (!(e instanceof ApiError)) console.error('[mock api]', e);
        reject(
          respond(status, {
            success: false,
            message: e?.message || 'Something went wrong',
            data: null,
          }),
        );
      }
    }, LATENCY_MS);
  });
