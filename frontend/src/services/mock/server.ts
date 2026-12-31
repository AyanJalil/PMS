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
import type {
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
  const wanted = new Map<string, number>();
  for (const it of body.items) {
    const qty = positiveInt(it?.quantity, 'Return quantity');
    wanted.set(it.medicineId, (wanted.get(it.medicineId) ?? 0) + qty);
  }
  const left = (l: SaleLine) => l.quantity - (l.returnedQty ?? 0);
  for (const [id, qty] of wanted) {
    const l = sale.items.find((x) => x.medicineId === id);
    if (!l) throw new ApiError(422, 'That medicine is not on this invoice');
    if (left(l) === 0) throw new ApiError(409, `${l.medicineName} was already returned in full`);
    if (qty > left(l)) throw new ApiError(409, `Only ${left(l)} unit(s) of ${l.medicineName} can be returned`);
  }
  const at = new Date().toISOString();
  db.counters.return = (db.counters.return ?? 0) + 1;
  const returnNo = `RET-${pad(db.counters.return)}`;
  const items: SaleReturn['items'] = [];
  for (const l of sale.items) {
    const qty = wanted.get(l.medicineId);
    if (!qty) continue;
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
    const amount = qty === left(l) ? round2(l.lineTotal - (l.returnedTotal ?? 0)) : round2(qty * l.unitPrice);
    items.push({
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      strength: l.strength,
      quantity: qty,
      unitPrice: l.unitPrice,
      amount,
      cost,
      batches: parts.map(({ batchNo, expiryDate, quantity }) => ({ batchNo, expiryDate, quantity })),
    });
    l.returnedQty = (l.returnedQty ?? 0) + qty;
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

const createSale = (
  db: DB,
  input: {
    patientId?: string | null;
    doctorId?: string | null;
    items: { medicineId: string; quantity: number }[];
    by: { id: string; name: string };
    at?: string;
  },
): Sale => {
  if (!Array.isArray(input.items) || input.items.length === 0)
    throw new ApiError(422, 'Add at least one medicine');

  // Merge duplicate lines of the same medicine.
  const merged = new Map<string, number>();
  for (const it of input.items) {
    const qty = positiveInt(it.quantity, 'Quantity');
    merged.set(it.medicineId, (merged.get(it.medicineId) ?? 0) + qty);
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
  for (const [medicineId, qty] of merged) {
    const m = withStock(findMedicine(db, medicineId));
    if (qty > m.availableQty)
      throw new ApiError(
        409,
        m.availableQty === 0
          ? `${m.name} is out of stock`
          : `Only ${m.availableQty} unit(s) of ${m.name} available, ${qty} requested`,
      );
  }

  const at = input.at ?? new Date().toISOString();
  db.counters.invoice += 1;
  const invoiceNo = `INV-${pad(db.counters.invoice)}`;
  const saleId = uid('s');

  const items: SaleLine[] = [];
  for (const [medicineId, qty] of merged) {
    const m = findMedicine(db, medicineId);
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
      lineTotal: round2(m.salePrice * qty),
      unitCost: round2(costOf(used) / qty),
      costTotal: round2(costOf(used)),
      batches: used,
    });
  }

  const sale: Sale = {
    id: saleId,
    invoiceNo,
    createdAt: at,
    patient: patient ? patientRef(patient) : null,
    items,
    grandTotal: round2(items.reduce((s, l) => s + l.lineTotal, 0)),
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
    createdBy: by,
    history: [
      { status: 'pending', at: atTime(2, 17), by },
      { status: 'ordered', at: atTime(1, 10), by },
    ],
  });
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
    throw new ApiError(401, 'Invalid email or password');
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

route('post', 'users', ADMIN_ONLY, ({ db, body, user }) => {
  const fields = readUser(db, body);
  if (body.role === undefined) throw new ApiError(422, 'Role is required');
  const now = new Date().toISOString();
  const u = {
    id: uid('u'),
    ...fields,
    role: body.role as UserRole,
    password: readPassword(body.password),
    isActive: true,
    lastLoginAt: null,
    createdBy: user.name,
    createdAt: now,
    updatedAt: now,
  };
  db.users.push(u);
  return userView(u);
});

route('put', 'users/:id', ADMIN_ONLY, ({ db, body, params, user }) => {
  const u = findUser(db, params.id);
  const fields = readUser(db, body, u.id);
  const role: UserRole = body.role ?? u.role;
  const isActive = body.isActive === undefined ? u.isActive : body.isActive === true;
  if (u.id === user.id && role !== u.role) throw new ApiError(422, 'You cannot change your own role');
  if (u.id === user.id && !isActive) throw new ApiError(422, 'You cannot disable your own account');
  Object.assign(u, fields, { role, isActive, updatedAt: new Date().toISOString() });
  return userView(u);
});

route('put', 'users/:id/password', ADMIN_ONLY, ({ db, body, params }) => {
  const u = findUser(db, params.id);
  u.password = readPassword(body.password);
  u.updatedAt = new Date().toISOString();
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
      { changedAt: at, changedBy: user.name, purchaseCost: fields.purchaseCost, salePrice: fields.salePrice },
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
        quantity: positiveInt(ob.quantity, 'Opening quantity'),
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
    fields.purchaseCost !== m.purchaseCost || fields.salePrice !== m.salePrice;
  Object.assign(m, fields, { updatedAt: new Date().toISOString() });
  // Past sales keep their own unitPrice, so this only affects new sales.
  if (priceChanged)
    m.priceHistory.push({
      changedAt: m.updatedAt,
      changedBy: user.name,
      purchaseCost: fields.purchaseCost,
      salePrice: fields.salePrice,
    });
  return withStock(m);
});

route('post', 'medicines/:id/receive', ADMIN, ({ db, params, body, user }) => {
  const m = findMedicine(db, params.id);
  const expiryDate = validDate(body.expiryDate, 'Expiry date');
  if (isExpired(expiryDate))
    throw new ApiError(422, 'This batch is already expired and cannot be received');
  const cost =
    body.purchaseCost === undefined || body.purchaseCost === ''
      ? m.purchaseCost
      : nonNegative(body.purchaseCost, 'Purchase cost');
  receiveStock(
    db,
    m,
    {
      batchNo: required(body.batchNo, 'Batch number'),
      expiryDate,
      quantity: positiveInt(body.quantity, 'Quantity'),
      purchaseCost: cost,
      note: (body.note ?? '').trim(),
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

route('get', 'sales', ADMIN, ({ db, query }) => {
  const date = query.get('date');
  const from = query.get('from');
  const to = query.get('to');
  const search = query.get('search') ?? '';
  const doctorId = query.get('doctorId') ?? '';
  const method = query.get('paymentMethod') ?? '';
  if (method && !PAYMENT_METHODS.includes(method as PaymentMethod)) throw new ApiError(422, 'Unknown payment method');
  return db.sales
    .filter((s) => {
      if (doctorId && s.doctor?.id !== doctorId) return false;
      if (method && methodOf(s.payment) !== method) return false;
      const day = localDay(s.createdAt);
      if (date && day !== date) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
      return matches(search, s.invoiceNo, s.patient?.name, s.patient?.phone, s.doctor?.name);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((s) => withProfit(db, s));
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
route('get', 'sales/:id', ADMIN, ({ db, params }) => {
  const sale = db.sales.find((s) => s.id === params.id);
  if (!sale) throw new ApiError(404, 'Invoice not found');
  return withProfit(db, sale);
});

route('post', 'sales/:id/returns', ADMIN, ({ db, params, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return withProfit(db, db.sales.find((s) => s.id === prev)!);
  requireShift(db, user);
  const sale = createReturn(db, params.id, body, user);
  markProcessed(db, body.clientRequestId, sale.id);
  return withProfit(db, sale);
});

route('post', 'sales', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return db.sales.find((s) => s.id === prev);
  requireShift(db, user);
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
        (s: number, it: any) => s + (db.medicines.find((m) => m.id === it.medicineId)?.salePrice ?? 0) * Number(it.quantity),
        0,
      ),
    );
    if (!Number.isFinite(cash) || cash < due)
      throw new ApiError(422, `Cash received is less than the total (${due.toFixed(2)})`);
  }
  const sale = createSale(db, { patientId: body.patientId, doctorId: body.doctorId, items: body.items, by: user });
  sale.payment =
    method !== 'cash'
      ? { method, ...(reference ? { reference } : {}) }
      : cash !== null
        ? { method, cash: round2(cash), change: round2(cash - sale.grandTotal) }
        : { method };
  markProcessed(db, body.clientRequestId, sale.id);
  return sale;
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
    return { medicineId: l.medicineId, medicineName: l.medicineName, batchNo, expiryDate, quantity, purchaseCost: l.unitPrice };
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
    receiveStock(db, db.medicines.find((y) => y.id === x.medicineId)!, { ...x, note: `From ${pr.requestNo}` }, { id: user.id, name: user.name }, 'receipt');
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
// What a vendor sees: the order, not whose prescriptions it came from.
const forVendor = (pr: PurchaseRequest, db?: DB) => ({
  id: pr.id,
  requestNo: pr.requestNo,
  status: pr.status,
  vendor: pr.vendor,
  note: pr.note,
  items: pr.items.map(({ soldQty: _s, ...l }) =>
    db ? { ...l, lastPrice: db.medicines.find((m) => m.id === l.medicineId)?.purchaseCost ?? 0 } : l,
  ),
  history: pr.history.filter((h) => h.status !== 'pending'),
  orderedAt: pr.history.find((h) => h.status === 'ordered')?.at ?? null,
  bill: pr.bill ?? null,
  payment: pr.payment ?? null,
  createdAt: pr.createdAt,
  updatedAt: pr.updatedAt,
});
// Doctors see what is bought, not what the pharmacy pays for it.
const forDoctor = ({ bill: _b, payment: _p, priceUpdates: _u, ...pr }: PurchaseRequest) => ({ ...pr, source: sourceOf(pr as PurchaseRequest) });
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

function createManualOrder(db: DB, body: any, user: Actor) {
  const v = findVendorUser(db, body.vendorId);
  const input: any[] = Array.isArray(body.items) ? body.items : [];
  if (input.length === 0) throw new ApiError(422, 'Add at least one medicine');
  const seen = new Set<string>();
  const items: PurchaseRequest['items'] = input.map((it) => {
    if (it?.newMedicine) {
      const nm = it.newMedicine;
      const name = required(nm.name, 'New medicine name');
      const dosageForm = String(nm.dosageForm ?? '').trim();
      if (dosageForm && !DOSAGE_FORMS.includes(dosageForm as never)) throw new ApiError(422, 'Unknown dosage form');
      const line = {
        medicineId: uid('m'),
        medicineName: name,
        company: required(nm.company, `Company of ${name}`),
        formula: required(nm.formula, `Formula of ${name}`),
        strength: String(nm.strength ?? '').trim(),
        dosageForm: (dosageForm || undefined) as PurchaseRequest['items'][number]['dosageForm'],
        soldQty: 0,
        quantity: positiveInt(it.quantity, `Quantity for ${name}`),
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
    };
  });
  items.sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));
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
  const doctorId = user.role === 'doctor' ? user.id : body.doctorId;
  const d = db.users.find((u) => u.id === doctorId && u.role === 'doctor');
  if (!d) throw new ApiError(404, 'Doctor not found');
  const from = validDate(body.from, 'From');
  const to = validDate(body.to, 'To');
  if (from > to) throw new ApiError(422, 'From date must be before To date');
  const input: any[] = Array.isArray(body.items) ? body.items : [];
  if (input.length === 0) throw new ApiError(422, 'Select at least one medicine');
  const seen = new Set<string>();
  const items = input.map((it) => {
    if (seen.has(it.medicineId)) throw new ApiError(422, 'The same medicine is listed twice');
    seen.add(it.medicineId);
    const m = findMedicine(db, it.medicineId);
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
    };
  });
  items.sort((a, b) => a.company.localeCompare(b.company) || a.medicineName.localeCompare(b.medicineName));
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
    const v = findVendorUser(db, body.vendorId);
    pr.vendor = { id: v.id, name: v.name };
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
    const items = pr.items.map((l) => {
      const p = byId.get(l.medicineId);
      if (!p) throw new ApiError(422, `Enter a price for ${l.medicineName}`);
      byId.delete(l.medicineId);
      const unitPrice = round2(Number(p.unitPrice));
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new ApiError(422, `Price of ${l.medicineName} must be more than 0`);
      return { medicineId: l.medicineId, medicineName: l.medicineName, quantity: l.quantity, unitPrice, amount: round2(unitPrice * l.quantity) };
    });
    if (byId.size) throw new ApiError(422, 'That medicine is not on this order');
    bill = { items, total: round2(items.reduce((n, x) => n + x.amount, 0)), at: new Date().toISOString(), by: { id: user.id, name: user.name } };
  }
  if (status === 'received' && source === 'staff' && !pr.bill) throw new ApiError(409, 'This order has no bill from the vendor yet');
  // Receiving a vendor order: the bill's prices become the purchase cost; new
  // sale prices may come with it (checked before anything changes).
  type PriceIn = { medicineId: string; purchaseCost?: number; salePrice?: number };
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
  }
  const prices: PriceIn[] =
    status === 'received' && source === 'staff'
      ? pr.bill!.items.map((l) => ({
          medicineId: l.medicineId,
          purchaseCost: l.unitPrice,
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
  const fresh = status === 'received' && source === 'staff' ? pr.items.filter((l) => l.newMedicine && !db.medicines.some((m) => m.id === l.medicineId)) : [];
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
      const purchaseCost = round2(Number(p.purchaseCost));
      const salePrice = round2(Number(p.salePrice));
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
        minStock: 0,
        batches: [],
        priceHistory: [{ changedAt: now, changedBy: user.name, purchaseCost, salePrice }],
        createdAt: now,
        updatedAt: now,
      } as MedicineRecord);
      done.push({ medicineId: line.medicineId, medicineName: line.medicineName, oldPurchaseCost: 0, purchaseCost, oldSalePrice: 0, salePrice, stockUpdated: 0, added: true });
      continue;
    }
    const purchaseCost = p.purchaseCost == null ? m.purchaseCost : round2(Number(p.purchaseCost));
    const salePrice = p.salePrice == null ? m.salePrice : round2(Number(p.salePrice));
    if (purchaseCost === m.purchaseCost && salePrice === m.salePrice) continue;
    const change = { medicineId: m.id, medicineName: m.name, oldPurchaseCost: m.purchaseCost, purchaseCost, oldSalePrice: m.salePrice, salePrice, stockUpdated: 0 };
    if (body.updateStock === true && purchaseCost !== m.purchaseCost)
      for (const b of m.batches)
        if (b.quantity > 0) {
          b.purchaseCost = purchaseCost;
          change.stockUpdated += b.quantity;
        }
    Object.assign(m, { purchaseCost, salePrice, updatedAt: now });
    m.priceHistory.push({ changedAt: now, changedBy: user.name, purchaseCost, salePrice });
    done.push(change);
  }
  if (done.length) pr.priceUpdates = done;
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
const openDrawer = (db: DB) => drawers(db).find((s) => s.status === 'open');
const drawerView = (db: DB, s: DrawerSession) => ({ ...s, summary: s.status === 'open' ? drawerSummary(db, s) : s.summary });
const SHIFT_NAME: Record<Shift, string> = { morning: 'morning', evening: 'evening' };
// Sales and returns happen in an open shift: the pharmacist's own, or any for an admin.
const requireShift = (db: DB, user: Actor) => {
  const s = openDrawer(db);
  if (!s) throw new ApiError(409, 'Start a shift first (POS → Start shift)');
  if (user.role !== 'admin' && s.openedBy.id !== user.id)
    throw new ApiError(409, `${s.openedBy.name}'s ${SHIFT_NAME[s.shift]} shift is still open. It must be closed before you can work.`);
  return s;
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
  db.receipt = {
    ...(value as unknown as ReceiptSettings),
    updatedAt: new Date().toISOString(),
    updatedBy: { id: user.id, name: user.name },
  };
  return db.receipt;
});

route('get', 'drawer', ADMIN, ({ db }) => {
  const s = openDrawer(db);
  return s ? drawerView(db, s) : null;
});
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
  const openingCash = drawerAmount(body.openingCash, 'Opening cash');
  const cur = openDrawer(db);
  if (cur) throw new ApiError(409, `${cur.openedBy.name}'s ${SHIFT_NAME[cur.shift]} shift is still open. It must be closed first.`);
  const s: DrawerSession = {
    id: uid('dr'),
    status: 'open',
    shift: body.shift,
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
  const s = requireShift(db, user);
  const { expectedCash } = drawerSummary(db, s);
  if (body.type === 'out' && amount > expectedCash)
    throw new ApiError(409, `Only Rs ${expectedCash.toFixed(2)} should be in the drawer`);
  s.moves.push({ at: new Date().toISOString(), by: user, type: body.type, amount, note: note || undefined });
  markProcessed(db, body.clientRequestId, s.id);
  return drawerView(db, s);
});
route('post', 'drawer/close', ADMIN, ({ db, body, user }) => {
  const countedCash = drawerAmount(body.countedCash, 'Counted cash');
  if (!openDrawer(db)) throw new ApiError(409, 'No shift is open');
  const s = requireShift(db, user);
  s.closedAt = new Date().toISOString();
  s.summary = drawerSummary(db, s);
  Object.assign(s, {
    status: 'closed',
    closedBy: user,
    countedCash,
    difference: round2(countedCash - s.summary.expectedCash),
    note: String(body.note ?? '').trim() || undefined,
  });
  return s;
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

route('get', 'dashboard/summary', ADMIN, ({ db, query }) => {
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
