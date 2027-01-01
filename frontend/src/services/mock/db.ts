// In-browser stand-in for the database. Everything lives in one localStorage
// key; services/mock/server.ts loads it fresh for every request and saves it
// only when a request succeeds, so a failed request never leaves half its
// changes behind (the same all-or-nothing rule the real API needs, SRS §10).
import { addDays, format, setDate, setHours, setMinutes, subDays, subMonths } from 'date-fns';
import type {
  Bill,
  Batch,
  PurchaseRequest,
  Medicine,
  Patient,
  Sale,
  StockMovement,
  DrawerSession,
  ReceiptSettings,
  UserRole,
} from '../../types';

export const DB_KEY = 'pharmacy-mock-db';
const DB_VERSION = 8; // 2: pharmacist role; 3: doctor records; 5: purchase requests made from doctor sales; 6: vendor; 7: vendor bill and payment; 8: vendor companies and prices

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  password: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdBy: string | null;
  companies?: string[]; // vendors: the companies they supply
  createdAt: string;
  updatedAt: string;
}

// What one vendor charges for one medicine, per unit; isDefault: picked for it.
export interface VendorPriceRecord {
  vendorId: string;
  medicineId: string;
  price: number | null;
  isDefault: boolean;
  source: 'admin' | 'bill';
}

export type MedicineRecord = Omit<
  Medicine,
  'availableQty' | 'expiredQty' | 'nearExpiryQty' | 'nearestExpiry' | 'isLowStock'
>;

export interface DB {
  version: number;
  users: UserRecord[];
  medicines: MedicineRecord[];
  patients: Patient[];
  sales: Sale[];
  purchaseRequests: PurchaseRequest[];
  movements: StockMovement[];
  counters: { invoice: number; purchaseRequest: number; return?: number; bill?: number };
  drawers?: DrawerSession[];
  bills?: Bill[]; // from the bill counter, paid at the cash counter
  receipt?: ReceiptSettings; // bill text the admin saved
  vendorPrices?: VendorPriceRecord[];
  processed: Record<string, string>; // clientRequestId -> created record id
}

export const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// null when nothing is stored yet (or it is from an older version): the
// server then seeds a fresh one.
export const readDB = (): DB | null => {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const db = JSON.parse(raw) as DB;
      if (db.version === DB_VERSION) return db;
    }
  } catch {
    // fall through to a fresh seed
  }
  return null;
};

export const saveDB = (db: DB) => {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
};

export const resetDB = () => {
  localStorage.removeItem(DB_KEY);
};

// ---------------------------------------------------------------------------
// Seed data
// ---------------------------------------------------------------------------

const d = (days: number) => format(addDays(new Date(), days), 'yyyy-MM-dd');

type SeedMed = [
  name: string,
  company: string,
  formula: string,
  strength: string,
  form: MedicineRecord['dosageForm'],
  cost: number,
  price: number,
  min: number,
  batches: [batchNo: string, expiresInDays: number, qty: number][],
];

const SEED_MEDICINES: SeedMed[] = [
  ['Panadol', 'GSK', 'Paracetamol', '500mg', 'Tablet', 1.6, 2.5, 200, [['PN2401', 420, 600], ['PN2312', 45, 120]]],
  ['Panadol Extra', 'GSK', 'Paracetamol + Caffeine', '500mg/65mg', 'Tablet', 3.2, 4.5, 100, [['PX2405', 510, 300]]],
  ['Brufen', 'Abbott', 'Ibuprofen', '400mg', 'Tablet', 4.1, 6, 100, [['BR2402', 300, 250]]],
  ['Augmentin', 'GSK', 'Amoxicillin + Clavulanic Acid', '625mg', 'Tablet', 38, 52, 60, [['AG2404', 380, 140]]],
  ['Amoxil', 'GSK', 'Amoxicillin', '250mg/5ml', 'Suspension', 95, 130, 15, [['AM2403', 70, 12]]],
  ['Flagyl', 'Sanofi', 'Metronidazole', '400mg', 'Tablet', 2.4, 3.6, 100, [['FL2310', -12, 40], ['FL2406', 460, 220]]],
  ['Risek', 'Getz Pharma', 'Omeprazole', '20mg', 'Capsule', 11, 16, 80, [['RS2405', 540, 180]]],
  ['Glucophage', 'Merck', 'Metformin', '500mg', 'Tablet', 3.5, 5.2, 150, [['GL2404', 610, 90]]],
  ['Lipiget', 'Getz Pharma', 'Atorvastatin', '10mg', 'Tablet', 14, 21, 60, [['LP2405', 400, 160]]],
  ['Ventolin Inhaler', 'GSK', 'Salbutamol', '100mcg', 'Inhaler', 310, 420, 10, [['VT2402', 260, 18]]],
  ['Calpol', 'GSK', 'Paracetamol', '120mg/5ml', 'Syrup', 85, 115, 20, [['CP2311', 25, 30]]],
  ['Softin', 'Hilton Pharma', 'Loratadine', '10mg', 'Tablet', 9, 13, 50, [['SF2404', 365, 0]]],
  ['Ponstan', 'Pfizer', 'Mefenamic Acid', '250mg', 'Capsule', 4.8, 7, 80, [['PS2403', 330, 210]]],
  ['Septran DS', 'GSK', 'Sulfamethoxazole + Trimethoprim', '800mg/160mg', 'Tablet', 6.5, 9.5, 60, [['SP2402', 15, 70]]],
  ['Disprin', 'Reckitt', 'Aspirin', '300mg', 'Tablet', 1.1, 1.8, 150, [['DS2405', 700, 500]]],
  ['Arinac', 'Abbott', 'Ibuprofen + Pseudoephedrine', '200mg/30mg', 'Tablet', 7.5, 11, 60, [['AR2404', 290, 45]]],
  ['Ceftriaxone', 'Searle', 'Ceftriaxone Sodium', '1g', 'Injection', 210, 290, 20, [['CF2405', 480, 35]]],
  ['Gaviscon', 'Reckitt', 'Sodium Alginate + Sodium Bicarbonate', '120ml', 'Suspension', 230, 310, 10, [['GV2404', 200, 24]]],
];

const SEED_PATIENTS: [string, string, string?][] = [
  ['Ahmed Raza', '0300-1234567', 'MR-1001'],
  ['Fatima Khan', '0321-7654321', 'MR-1002'],
  ['Usman Ali', '0333-4455667'],
  ['Ayesha Siddiqui', '0345-9988776', 'MR-1004'],
  ['Bilal Hussain', '0312-3344556'],
];

export const seedDB = (): DB => {
  const created = subDays(new Date(), 30).toISOString();
  const account = (id: string, name: string, email: string, password: string, role: UserRole): UserRecord => ({
    id,
    name,
    email,
    password,
    role,
    isActive: true,
    lastLoginAt: null,
    createdBy: null,
    createdAt: created,
    updatedAt: created,
  });
  const admin = account('u_admin', 'Pharmacy Admin', 'admin@pharmacy.com', 'admin123', 'admin');
  // Day-to-day pharmacy work in the sample history is done by the pharmacist.
  const pharmacist = account('u_pharmacist', 'Sana Pharmacist', 'pharmacist@pharmacy.com', 'pharma123', 'pharmacist');
  const doctor = account('u_doctor', 'Dr. Kamran Malik', 'doctor@pharmacy.com', 'doctor123', 'doctor');
  const doctor2 = account('u_doctor2', 'Dr. Hina Javed', 'hina@pharmacy.com', 'doctor123', 'doctor');
  const vendor = { ...account('u_vendor', 'Medi Supplies Co.', 'vendor@pharmacy.com', 'vendor123', 'vendor'), companies: ['Abbott', 'Getz Pharma', 'GSK', 'Merck', 'Sanofi', 'Searle'] };
  const vendor2 = { ...account('u_vendor2', 'Zenith Distributors', 'zenith@pharmacy.com', 'vendor123', 'vendor'), companies: ['Abbott', 'GSK', 'Hilton Pharma', 'Pfizer', 'Reckitt'] };

  const db: DB = {
    version: DB_VERSION,
    users: [admin, pharmacist, doctor, doctor2, vendor, vendor2],
    medicines: [],
    patients: [],
    sales: [],
    purchaseRequests: [],
    movements: [],
    counters: { invoice: 0, purchaseRequest: 0 },
    processed: {},
  };
  const by = { id: pharmacist.id, name: pharmacist.name };

  SEED_MEDICINES.forEach(([name, company, formula, strength, form, cost, price, min, batches], i) => {
    const id = `m_${i + 1}`;
    const receivedAt = subDays(new Date(), 30).toISOString();
    const recBatches: Batch[] = batches.map(([batchNo, days, qty], j) => ({
      id: `b_${i + 1}_${j + 1}`,
      batchNo,
      expiryDate: d(days),
      quantity: qty,
      purchaseCost: cost,
      receivedAt,
    }));
    db.medicines.push({
      id,
      name,
      brandName: '',
      company,
      formula,
      strength,
      dosageForm: form,
      purchaseCost: cost,
      salePrice: price,
      minStock: min,
      batches: recBatches,
      priceHistory: [{ changedAt: receivedAt, changedBy: by.name, purchaseCost: cost, salePrice: price }],
      createdAt: receivedAt,
      updatedAt: receivedAt,
    });
    recBatches.forEach((b) =>
      db.movements.push({
        id: uid('mv'),
        at: receivedAt,
        medicineId: id,
        batchNo: b.batchNo,
        change: b.quantity,
        reason: 'opening',
        by,
      }),
    );
  });

  SEED_PATIENTS.forEach(([name, phone, identifier], i) => {
    db.patients.push({
      id: `p_${i + 1}`,
      name,
      phone,
      identifier: identifier ?? '',
      createdAt: subDays(new Date(), 20 - i).toISOString(),
    });
  });

  return db;
};

// A little history so the dashboard and patient pages are not empty on first
// run. Applied through the real sale logic in server.ts. Same as the backend seed.
// doctor: 0 = Dr. Kamran Malik, 1 = Dr. Hina Javed (whose prescription it was).
export const SEED_ACTIVITY: {
  daysAgo: number;
  hour: number;
  patient: number | null;
  doctor: number | null;
  items: [medicineIndex: number, qty: number][];
}[] = [
  { daysAgo: 6, hour: 10, patient: 0, doctor: null, items: [[0, 20], [6, 14]] },
  { daysAgo: 5, hour: 12, patient: null, doctor: null, items: [[2, 10]] },
  { daysAgo: 5, hour: 17, patient: 1, doctor: 0, items: [[3, 14], [10, 1]] },
  { daysAgo: 4, hour: 11, patient: 2, doctor: 1, items: [[7, 60]] },
  { daysAgo: 3, hour: 15, patient: null, doctor: null, items: [[14, 30], [0, 10]] },
  { daysAgo: 2, hour: 9, patient: 3, doctor: 0, items: [[8, 30], [12, 10]] },
  { daysAgo: 1, hour: 13, patient: 4, doctor: null, items: [[9, 1], [1, 20]] },
  { daysAgo: 1, hour: 18, patient: null, doctor: 1, items: [[5, 21]] },
  { daysAgo: 0, hour: 9, patient: 0, doctor: 0, items: [[13, 10], [6, 14]] },
  { daysAgo: 0, hour: 10, patient: null, doctor: null, items: [[0, 12]] },
];

// Last month on fixed days, so each doctor has a monthly purchase request.
export const LAST_MONTH_ACTIVITY: {
  day: number;
  hour: number;
  patient: number | null;
  doctor: number;
  items: [medicineIndex: number, qty: number][];
}[] = [
  { day: 4, hour: 11, patient: 1, doctor: 0, items: [[3, 14], [0, 10]] },
  { day: 9, hour: 16, patient: null, doctor: 1, items: [[7, 30]] },
  { day: 15, hour: 10, patient: 3, doctor: 0, items: [[6, 14], [12, 10]] },
  { day: 21, hour: 12, patient: 0, doctor: 1, items: [[2, 10], [13, 6]] },
  { day: 26, hour: 17, patient: 4, doctor: 0, items: [[8, 20], [0, 10]] },
];

export const lastMonthAt = (day: number, hour: number) =>
  setMinutes(setHours(setDate(subMonths(new Date(), 1), day), hour), 15).toISOString();

export const atTime = (daysAgo: number, hour: number) =>
  setMinutes(setHours(subDays(new Date(), daysAgo), hour), 15).toISOString();
