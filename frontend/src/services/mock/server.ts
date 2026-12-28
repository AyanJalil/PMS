// Mock implementation of the pharmacy REST API.
//
// It answers the same URLs, payloads and { success, message, data } envelope
// the real backend must provide, and enforces the SRS business rules, so the
// frontend can be built and tested end to end before the backend exists.
// Read this file as the API contract when building the backend.
import { endOfMonth, format, parseISO, startOfMonth, subDays, subMonths } from 'date-fns';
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
import { NEAR_EXPIRY_DAYS } from '../../constants';
import type {
  PurchaseRequest,
  ExpiryAlert,
  Medicine,
  Sale,
  MedicineSalesReport,
  MedicineSalesRow,
  SaleLine,
  UserRole,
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
    const profit = round2(l.lineTotal - costTotal);
    return { ...l, unitCost: l.unitCost ?? round2(costTotal / l.quantity), costTotal, profit, margin: marginOf(profit, l.lineTotal) };
  });
  const costTotal = round2(items.reduce((x, l) => x + l.costTotal, 0));
  const profit = round2(s.grandTotal - costTotal);
  return { ...s, items, costTotal, profit, margin: marginOf(profit, s.grandTotal), costEstimated: estimated };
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
  const invoiceNo = `INV-${format(parseISO(at), 'yyMMdd')}-${pad(db.counters.invoice)}`;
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
route('get', 'auth/me', BOTH, ({ user }) => user);

// --- Users (admin only) ------------------------------------------------------

const ROLES: UserRole[] = ['admin', 'pharmacist', 'doctor'];
const userView = ({ password: _password, ...u }: DB['users'][number]) => u;
const readUser = (db: DB, body: any, exceptId?: string) => {
  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!name) throw new ApiError(422, 'Name is required');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(422, 'Email is not valid');
  if (body.role !== undefined && !ROLES.includes(body.role))
    throw new ApiError(422, 'Role must be admin, pharmacist or doctor');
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
  return db.sales
    .filter((s) => {
      if (doctorId && s.doctor?.id !== doctorId) return false;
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
      r.quantity += l.quantity;
      r.sales += 1;
      r.costTotal += l.costTotal ?? 0;
      r.saleTotal += l.lineTotal;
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

// Invoices show the patient, so they are for pharmacy staff only.
route('get', 'sales/:id', ADMIN, ({ db, params }) => {
  const sale = db.sales.find((s) => s.id === params.id);
  if (!sale) throw new ApiError(404, 'Invoice not found');
  return withProfit(db, sale);
});

route('post', 'sales', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return db.sales.find((s) => s.id === prev);
  const sale = createSale(db, { patientId: body.patientId, doctorId: body.doctorId, items: body.items, by: user });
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
        ...(isDoctor ? {} : { saleId: s.id, doctor: s.doctor, lineTotal: l.lineTotal }),
        ...info,
        quantity: l.quantity,
      });
      const row = byMedicine.get(l.medicineId) ?? {
        ...info,
        quantity: 0,
        times: 0,
        lastSoldAt: s.createdAt,
        ...(isDoctor ? {} : { amount: 0 }),
      };
      row.quantity += l.quantity;
      row.times += 1;
      if (!isDoctor) row.amount = round2(row.amount + l.lineTotal);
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
route('get', 'doctor-records', BOTH, ({ db, query, user }) => {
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

// Made by staff from one doctor's sales in a period. They change no stock.
const PR_NEXT: Record<string, string[]> = {
  pending: ['ordered', 'cancelled'],
  ordered: ['received', 'cancelled'],
  received: [],
  cancelled: [],
};

const findPR = (db: DB, id: string, user: Actor) => {
  const pr = db.purchaseRequests.find((p) => p.id === id);
  if (!pr) throw new ApiError(404, 'Purchase request not found');
  if (user.role === 'doctor' && pr.doctor.id !== user.id)
    throw new ApiError(403, 'This purchase request belongs to another doctor');
  return pr;
};

route('get', 'purchase-requests/doctors', ADMIN, ({ db }) => {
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
        .filter((p) => p.doctor.id === u.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        doctor: { id: u.id, name: u.name, email: u.email },
        lastMonth: {
          from,
          to,
          units: sales.reduce((n, s) => n + s.items.reduce((x, l) => x + l.quantity, 0), 0),
          medicines: new Set(sales.flatMap((s) => s.items.map((l) => l.medicineId))).size,
          sales: sales.length,
        },
        openRequests: mine.filter((p) => p.status === 'pending' || p.status === 'ordered').length,
        lastRequest: mine[0] ? { at: mine[0].createdAt, requestNo: mine[0].requestNo } : null,
      };
    });
});

route('get', 'purchase-requests', BOTH, ({ db, query, user }) => {
  const doctorId = user.role === 'doctor' ? user.id : query.get('doctorId') ?? '';
  const status = query.get('status') ?? '';
  const search = query.get('search') ?? '';
  return db.purchaseRequests
    .filter((p) => !doctorId || p.doctor.id === doctorId)
    .filter((p) => !status || p.status === status)
    .filter((p) => matches(search, p.requestNo, p.doctor.name, ...p.items.flatMap((i) => [i.medicineName, i.company])))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
});

route('get', 'purchase-requests/:id', BOTH, ({ db, params, user }) => findPR(db, params.id, user));

route('post', 'purchase-requests', ADMIN, ({ db, body, user }) => {
  const prev = alreadyProcessed(db, body.clientRequestId);
  if (prev) return db.purchaseRequests.find((p) => p.id === prev);
  const d = db.users.find((u) => u.id === body.doctorId && u.role === 'doctor');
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
    createdBy: by,
    history: [{ status: 'pending', at: now, by }],
  };
  db.purchaseRequests.push(pr);
  markProcessed(db, body.clientRequestId, pr.id);
  return pr;
});

route('put', 'purchase-requests/:id/status', ADMIN, ({ db, params, body, user }) => {
  const pr = findPR(db, params.id, user);
  const status = body.status;
  if (!(status in PR_NEXT)) throw new ApiError(422, 'Unknown status');
  if (!PR_NEXT[pr.status].includes(status))
    throw new ApiError(409, `A ${pr.status} purchase request cannot be marked ${status}`);
  const now = new Date().toISOString();
  pr.status = status;
  pr.updatedAt = now;
  pr.history.push({ status, at: now, by: { id: user.id, name: user.name } });
  return pr;
});

// --- Dashboard ------------------------------------------------------------

route('get', 'dashboard/summary', ADMIN, ({ db, query }) => {
  const date = query.get('date') || today();
  const t = today();
  const meds = db.medicines.map(withStock);
  const sales = db.sales
    .filter((s) => localDay(s.createdAt) === date)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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

  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const day = format(subDays(parseISO(date), 6 - i), 'yyyy-MM-dd');
    const daySales = db.sales.filter((s) => localDay(s.createdAt) === day);
    return {
      date: day,
      total: round2(daySales.reduce((s, x) => s + x.grandTotal, 0)),
      count: daySales.length,
    };
  });

  return {
    date,
    salesTotal: round2(sales.reduce((s, x) => s + x.grandTotal, 0)),
    salesCount: sales.length,
    sales,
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
    orderedRequests: db.purchaseRequests.filter((p) => p.status === 'ordered').length,
    last7Days,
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
