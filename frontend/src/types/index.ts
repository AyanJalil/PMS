// Shared shapes between the screens and the API (services/*).
// The mock backend in services/mock returns exactly these, so the real
// backend should follow the same contract.

// admin: pharmacy work + user management; pharmacist: pharmacy work; doctor: doctor portal.
export type UserRole = 'admin' | 'pharmacist' | 'doctor';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

// An account as the admin's user management screen sees it.
export interface ManagedUser extends User {
  isActive: boolean;
  lastLoginAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserPayload {
  name: string;
  email: string;
  role: UserRole;
  isActive?: boolean;
  password?: string; // only when creating
}

export type DosageForm =
  | 'Tablet'
  | 'Capsule'
  | 'Syrup'
  | 'Suspension'
  | 'Injection'
  | 'Drops'
  | 'Cream'
  | 'Ointment'
  | 'Inhaler'
  | 'Sachet'
  | 'Other';

export interface Batch {
  id: string;
  batchNo: string;
  expiryDate: string; // yyyy-MM-dd
  quantity: number; // units remaining in this batch
  purchaseCost: number;
  receivedAt: string; // ISO
}

export interface PriceChange {
  changedAt: string;
  changedBy: string;
  purchaseCost: number;
  salePrice: number;
}

export interface Medicine {
  id: string;
  name: string;
  brandName?: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: DosageForm | '';
  purchaseCost: number;
  salePrice: number;
  minStock: number;
  batches: Batch[];
  priceHistory: PriceChange[];
  createdAt: string;
  updatedAt: string;
  // Computed by the API on every read:
  availableQty: number; // units in non-expired batches (what can be sold)
  expiredQty: number;
  nearExpiryQty: number;
  nearestExpiry: string | null;
  isLowStock: boolean;
}

export interface MedicinePayload {
  name: string;
  brandName?: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: DosageForm | '';
  purchaseCost: number;
  salePrice: number;
  minStock: number;
  // Only on create: opening stock (workflow A in the SRS)
  openingBatch?: {
    batchNo: string;
    expiryDate: string;
    quantity: number;
  };
}

export interface ReceiveStockPayload {
  batchNo: string;
  expiryDate: string;
  quantity: number;
  purchaseCost?: number;
  note?: string;
}

export interface StockMovement {
  id: string;
  at: string;
  medicineId: string;
  batchNo: string;
  change: number; // + received, − sold
  reason: 'opening' | 'receipt' | 'sale';
  refId?: string; // sale id for deductions
  refNo?: string; // invoice number for deductions
  note?: string;
  by: { id: string; name: string };
}

export interface Patient {
  id: string;
  name: string;
  phone: string;
  identifier?: string;
  createdAt: string;
}

export interface PatientPayload {
  name: string;
  phone: string;
  identifier?: string;
}

export interface SaleLine {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  quantity: number;
  unitPrice: number; // price at the time of sale; never recalculated
  lineTotal: number;
  batches: { batchNo: string; expiryDate: string; quantity: number; purchaseCost?: number }[];
  // What the pharmacy paid (average over the batches used). The API adds
  // profit and margin (% of the sale price) when it sends a sale to staff.
  unitCost?: number;
  costTotal?: number;
  profit?: number;
  margin?: number;
}

export interface Sale {
  id: string;
  invoiceNo: string;
  createdAt: string;
  patient: { id: string; name: string; phone: string; identifier?: string } | null;
  items: SaleLine[];
  grandTotal: number;
  costTotal?: number;
  profit?: number;
  margin?: number; // profit as % of grandTotal
  // True for sales made before costs were recorded: cost comes from the batch's current cost.
  costEstimated?: boolean;
  soldBy: { id: string; name: string };
  // The doctor whose prescription it was, if the pharmacist recorded one.
  doctor?: { id: string; name: string } | null;
  type: 'counter' | 'doctor_order'; // doctor_order: older sales only
}

// Medicine Sales report: one row per medicine sold in a period.
export interface MedicineSalesRow {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  quantity: number;
  sales: number; // invoices it appeared on
  unitCost: number; // average purchase cost per unit
  unitPrice: number; // average sale price per unit
  costTotal: number;
  saleTotal: number;
  profit: number;
  margin: number; // profit as % of saleTotal
}

export interface MedicineSalesReport {
  from: string;
  to: string;
  salesCount: number;
  companies: string[];
  rows: MedicineSalesRow[];
  totals: { quantity: number; costTotal: number; saleTotal: number; profit: number; margin: number };
  costEstimated: boolean; // some sales predate recorded costs
}

export interface SaleItemInput {
  medicineId: string;
  quantity: number;
}

export interface CreateSalePayload {
  patientId?: string | null;
  doctorId?: string | null;
  items: SaleItemInput[];
  clientRequestId: string; // prevents duplicate submissions
}

// What a doctor's record shows: medicines sold on their prescriptions.
// Never includes patient details. saleId, doctor and amounts are only
// sent to pharmacy staff.
export interface DoctorRecordRow {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  quantity: number; // units in the period
  times: number; // number of sale lines
  lastSoldAt: string;
  amount?: number;
  availableQty?: number; // current stock
  minStock?: number;
}

export interface DoctorRecordLine {
  createdAt: string;
  invoiceNo: string;
  saleId?: string;
  doctor?: { id: string; name: string };
  lineTotal?: number;
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  quantity: number;
}

export interface DoctorRecord {
  doctor: { id: string; name: string } | null; // null = all doctors
  from: string;
  to: string;
  salesCount: number;
  totalUnits: number;
  summary: DoctorRecordRow[];
  lines: DoctorRecordLine[];
}

// What the pharmacy will buy again, made by staff from one doctor's sales in
// a period: one row per medicine. It changes no stock.
export type PurchaseRequestStatus = 'pending' | 'ordered' | 'received' | 'cancelled';

export interface PurchaseRequestLine {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  soldQty: number; // sold on the doctor's prescriptions in the period
  quantity: number; // to buy
}

export interface PurchaseRequest {
  id: string;
  requestNo: string;
  createdAt: string;
  updatedAt: string;
  doctor: { id: string; name: string };
  period: { from: string; to: string };
  items: PurchaseRequestLine[];
  note: string;
  status: PurchaseRequestStatus;
  createdBy: { id: string; name: string };
  history: { status: PurchaseRequestStatus; at: string; by: { id: string; name: string } }[];
}

export interface CreatePurchaseRequestPayload {
  doctorId: string;
  from: string;
  to: string;
  items: { medicineId: string; quantity: number; soldQty?: number }[];
  note?: string;
  clientRequestId: string;
}

// One row of the doctor list on the Purchase Requests page.
export interface DoctorRequestSummary {
  doctor: { id: string; name: string; email: string };
  lastMonth: { from: string; to: string; units: number; medicines: number; sales: number };
  openRequests: number; // pending or ordered
  lastRequest: { at: string; requestNo: string } | null;
}

export interface ExpiryAlert {
  medicineId: string;
  medicineName: string;
  company: string;
  batchNo: string;
  expiryDate: string;
  quantity: number;
  daysLeft: number;
}

export interface DashboardSummary {
  date: string;
  salesTotal: number;
  salesCount: number;
  sales: Sale[];
  totalMedicines: number;
  inStockMedicines: number;
  outOfStockMedicines: number;
  totalUnits: number;
  stockValue: number; // at purchase cost
  lowStock: Medicine[];
  expired: ExpiryAlert[];
  nearExpiry: ExpiryAlert[];
  orderedRequests: number; // purchase requests ordered, waiting for delivery
  pendingRequests: number; // purchase requests not ordered yet
  last7Days: { date: string; total: number; count: number }[];
}

export interface PatientHistory {
  patient: Patient;
  sales: Sale[];
}

// Every endpoint answers with this envelope, like the HVAC backend.
export interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data: T;
}
