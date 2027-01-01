import type { BillLayout } from '../utils/billLayout';
// Shared shapes between the screens and the API (services/*).
// The mock backend in services/mock returns exactly these, so the real
// backend should follow the same contract.

// admin: pharmacy work + user management; pharmacist: pharmacy work; doctor: doctor portal.
export type UserRole = 'admin' | 'pharmacist' | 'doctor' | 'vendor';
// Picked by the pharmacist when starting a shift at the POS.
export type Shift = 'morning' | 'evening';
// cash: the drawer, takes payment (and may bill too); bill: only makes bills,
// which wait at the cash counter as pending bills.
export type Counter = 'cash' | 'bill';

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
  companies?: string[]; // vendors: the companies they supply
  createdAt: string;
  updatedAt: string;
}

// A vendor on the admin's Vendors list, with what was ordered from them
// (cancelled orders left out). billed / unpaid: received orders' bills.
export interface VendorSummary extends ManagedUser {
  companies: string[];
  orders: number;
  open: number; // ordered, accepted or dispatched
  received: number;
  billed: number;
  unpaid: number;
  lastOrderAt: string | null;
}

export interface UserPayload {
  name: string;
  email: string;
  role: UserRole;
  isActive?: boolean;
  password?: string; // only when creating
  companies?: string[]; // a new vendor's companies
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
  packPrice?: number;
}

export interface Medicine {
  id: string;
  name: string;
  brandName?: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: DosageForm | '';
  purchaseCost: number; // per unit
  salePrice: number; // per unit
  // Units in one box: 0 = sold in units only. packPrice: the admin's box
  // price (null: packSize x salePrice); boxPrice: what a box sells for.
  packSize?: number;
  packPrice?: number | null;
  boxPrice?: number | null;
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
  packSize?: number | '';
  packPrice?: number | '' | null;
  minStock: number;
  // Only on create: opening stock (workflow A in the SRS); unit box: quantity in boxes.
  openingBatch?: {
    batchNo: string;
    expiryDate: string;
    quantity: number;
    unit?: 'unit' | 'box';
  };
}

export interface ReceiveStockPayload {
  batchNo: string;
  expiryDate: string;
  quantity: number;
  // box: quantity in boxes and purchaseCost per box.
  unit?: 'unit' | 'box';
  purchaseCost?: number;
  note?: string;
}

export interface StockMovement {
  id: string;
  at: string;
  medicineId: string;
  batchNo: string;
  change: number; // + received, − sold
  reason: 'opening' | 'receipt' | 'sale' | 'return';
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
  quantity: number; // units, boxes included
  unitPrice: number; // price of a loose unit at the time of sale; never recalculated
  // Whole boxes among the units, charged at boxPrice each (missing: sold in units).
  boxes?: number;
  packSize?: number;
  boxPrice?: number;
  lineTotal: number;
  // With a bill discount: the full price and this line's share of the discount;
  // lineTotal is then what the customer paid for the line.
  grossTotal?: number;
  discount?: number;
  // returned: units of this batch given back on returns so far.
  batches: { batchNo: string; expiryDate: string; quantity: number; purchaseCost?: number; returned?: number }[];
  // Running totals of what customers returned from this line.
  returnedQty?: number;
  returnedBoxes?: number;
  returnedTotal?: number;
  returnedCost?: number;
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
  // Only on a discounted sale: the lines at full price, the discount in Rs,
  // and its percentage when it was given as one.
  subTotal?: number;
  discount?: number;
  discountPercent?: number;
  costTotal?: number;
  profit?: number;
  margin?: number; // profit as % of grandTotal
  // True for sales made before costs were recorded: cost comes from the batch's current cost.
  costEstimated?: boolean;
  soldBy: { id: string; name: string };
  // When it paid a bill from the bill counter: the bill and who made it.
  bill?: { id: string; billNo: string; by: { id: string; name: string } };
  // The doctor whose prescription it was, if the pharmacist recorded one.
  doctor?: { id: string; name: string } | null;
  type: 'counter' | 'doctor_order'; // doctor_order: older sales only
  // How it was paid (older sales have no method: cash). cash and change: for
  // cash, when typed in; reference: transaction no. of a card / wallet / bank payment.
  payment?: { method?: PaymentMethod; cash?: number; change?: number; reference?: string };
  // Customer returns against this invoice. Profit and margin are net of them.
  returns?: SaleReturn[];
  returnedTotal?: number;
  returnedCost?: number;
  netTotal?: number; // grandTotal - returnedTotal
}

export interface SaleReturn {
  returnNo: string;
  at: string;
  by: { id: string; name: string };
  reason?: string;
  items: {
    medicineId: string;
    medicineName: string;
    strength?: string;
    quantity: number; // units, boxes included
    boxes?: number;
    unitPrice: number;
    amount: number; // refunded
    cost: number;
    batches: { batchNo: string; expiryDate: string; quantity: number }[];
  }[];
  refund: number;
  cost: number;
}

export interface CreateReturnPayload {
  // quantity: loose units; boxes: whole boxes of a line sold by the box.
  items: { medicineId: string; quantity: number; boxes?: number }[];
  reason?: string;
  clientRequestId: string;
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
  quantity: number; // loose units
  boxes?: number; // whole boxes, at the box price
}

export type PaymentMethod = 'cash' | 'card' | 'easypaisa' | 'jazzcash' | 'bank';

export interface CreateSalePayload {
  patientId?: string | null;
  doctorId?: string | null;
  items: SaleItemInput[];
  paymentMethod?: PaymentMethod; // cash when left out
  cashReceived?: number | null; // cash only; when typed in: saved with the change
  paymentRef?: string; // transaction no. for card / Easypaisa / JazzCash / bank
  // A bill discount: a percentage or an amount in Rs, at most maxDiscountPercent.
  discountPercent?: number;
  discount?: number;
  billId?: string; // the pending bill from the bill counter this sale pays
  clientRequestId: string; // prevents duplicate submissions
}

// The cash drawer, one session per shift.
//   expectedCash = openingCash + salesTotal - refundsTotal + cashIn - cashOut
export interface DrawerSummary {
  salesCount: number;
  salesTotal: number;
  // Older closings have neither: all their sales were cash.
  cashSalesTotal?: number;
  byMethod?: Partial<Record<PaymentMethod, number>>;
  refundsCount: number;
  refundsTotal: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  // Bill counter: the bills sent in the shift and what became of them.
  billsCount?: number;
  billsTotal?: number;
  billsPaid?: number;
  billsPending?: number;
  billsCancelled?: number;
}

export interface DrawerMove {
  at: string;
  by: { id: string; name: string };
  type: 'in' | 'out';
  amount: number;
  note?: string;
}

// A shift at the counter with its cash drawer; closing it is the shift record.
export interface DrawerSession {
  id: string;
  status: 'open' | 'closed';
  shift: Shift;
  counter: Counter;
  openedAt: string;
  openedBy: { id: string; name: string };
  openingCash: number;
  moves: DrawerMove[];
  closedAt?: string;
  closedBy?: { id: string; name: string };
  summary: DrawerSummary;
  countedCash?: number;
  difference?: number; // counted - expected: + over, - short
  note?: string;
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
  packSize?: number; // units per box (0: none)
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
// pending -> ordered (sent to a vendor) -> dispatched (by the vendor) -> received; or cancelled.
// Vendor orders: pending -> ordered (sent) -> accepted -> dispatched (bill) -> received.
// Doctor requests: pending -> approved -> received.
export type PurchaseRequestStatus =
  | 'pending'
  | 'approved'
  | 'ordered'
  | 'accepted'
  | 'dispatched'
  | 'received'
  | 'cancelled';
// staff = a vendor order made by the admin; doctor = a doctor's own request.
export type PurchaseRequestSource = 'staff' | 'doctor';
export type VendorPaymentStatus = 'pending' | 'paid';

// The vendor's bill, written when they dispatch the order.
export interface VendorBill {
  // quantity and unitPrice per box on a line ordered by the box (packSize set).
  items: { medicineId: string; medicineName: string; quantity: number; packSize?: number; unitPrice: number; amount: number }[];
  // Lines the vendor cannot supply: not on the bill, not received.
  rejected?: RejectedLine[];
  total: number;
  at: string;
  by: { id: string; name: string };
}

export interface RejectedLine {
  medicineId: string;
  medicineName: string;
  company?: string;
  quantity: number; // boxes when packSize is set
  packSize?: number;
  reason: string; // may be empty
}

// A line of the vendor's bill as sent: priced, or rejected.
export type DispatchLine = { medicineId: string; unitPrice: number } | { medicineId: string; rejected: true; reason?: string };

// Admin dashboard: medicines vendors rejected on bills sent in the period.
export interface DashboardRejected {
  total: number;
  vendors: { vendorId: string | null; vendorName: string; items: number; orders: number }[];
  items: (RejectedLine & { requestId: string; requestNo: string; vendorId: string | null; vendorName: string; at: string })[];
}

// The old bill: the order at the inventory's purchase cost, written when it
// was sent to the vendor. unitPrice / amount are null on a new medicine.
export interface OrderBill {
  items: { medicineId: string; medicineName: string; quantity: number; packSize?: number; unitPrice: number | null; amount: number | null }[];
  total: number; // of the priced lines
  at: string;
  by: { id: string; name: string };
}

export interface VendorPayment {
  status: VendorPaymentStatus;
  paidAt?: string | null;
  paidBy?: { id: string; name: string } | null;
}

export interface PurchaseRequestLine {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  dosageForm?: string;
  soldQty: number; // sold on the doctor's prescriptions in the period (units)
  quantity: number; // to buy: boxes when packSize is set
  packSize?: number; // units per box, when ordered by the box
  newPackSize?: number; // a new medicine's own box size
  // Not in the inventory yet; added (with a sale price) when received.
  newMedicine?: boolean;
}

export interface PurchaseRequest {
  id: string;
  requestNo: string;
  createdAt: string;
  updatedAt: string;
  // Missing on an order the admin made by hand.
  doctor?: { id: string; name: string } | null;
  period?: { from: string; to: string } | null;
  items: PurchaseRequestLine[];
  note: string;
  status: PurchaseRequestStatus;
  source?: PurchaseRequestSource;
  // The supplier it was ordered from (set when marked ordered).
  vendor?: { id: string; name: string } | null;
  // A pending request made for one vendor: sent to them unless changed. Staff only.
  plannedVendor?: { id: string; name: string } | null;
  // Staff only (doctors never get these).
  orderBill?: OrderBill | null; // old bill, at our cost when sent
  bill?: VendorBill | null; // new bill, the vendor's
  payment?: VendorPayment | null;
  // Prices changed in the inventory when it was received.
  priceUpdates?: {
    medicineId: string;
    medicineName: string;
    oldPurchaseCost: number;
    purchaseCost: number;
    oldSalePrice: number;
    salePrice: number;
    // Box price change; a missing one of the pair means units per box x unit price.
    oldPackPrice?: number;
    packPrice?: number;
    stockUpdated: number;
    added?: boolean; // a new medicine added to the inventory on receiving
  }[];
  // Stock put into the inventory from this order; missing or empty on orders
  // received before receiving added stock.
  stockReceived?: {
    medicineId: string;
    medicineName: string;
    batchNo: string;
    expiryDate: string;
    quantity: number; // units
    boxes?: number; // received by the box: quantity = boxes x packSize
    packSize?: number;
    purchaseCost: number; // per unit
  }[];
  stockReceivedAt?: string | null;
  createdBy: { id: string; name: string };
  history: { status: PurchaseRequestStatus; at: string; by: { id: string; name: string } }[];
}

// An order the admin makes by hand, sent straight to a vendor.
export interface CreateVendorOrderPayload {
  vendorId: string;
  items: (
    | { medicineId: string; quantity: number; unit?: 'unit' | 'box' }
    | {
        newMedicine: {
          name: string;
          company: string;
          formula: string;
          strength?: string;
          dosageForm?: DosageForm;
          packSize?: number;
        };
        quantity: number;
        unit?: 'unit' | 'box';
      }
  )[];
  note?: string;
  clientRequestId: string;
}

// A vendor who can supply a medicine, and what they charge for it.
export interface VendorOption {
  vendorId: string;
  name: string;
  price: number | null; // per unit; null = not known
  isDefault: boolean;
  suppliesCompany: boolean; // the medicine's company is on the vendor's list
}
// default: marked default · lowest: cheapest · company: supplies the company,
// no price known · only: the only vendor there is.
export type VendorPickReason = 'default' | 'lowest' | 'company' | 'only';
export interface VendorChoice {
  options: VendorOption[]; // best first
  chosen: { vendorId: string | null; reason: VendorPickReason | null };
}
export interface VendorMedicineRow extends VendorChoice {
  medicine: {
    id: string;
    name: string;
    strength?: string;
    company: string;
    formula: string;
    dosageForm?: DosageForm | '';
    packSize: number;
    purchaseCost: number;
  };
  lowest: number | null; // lowest known price, per unit
}
export interface VendorOptions {
  vendors: { id: string; name: string; companies: string[] }[]; // every active vendor
  medicines: Record<string, VendorChoice>; // by medicine id
  companies: Record<string, VendorChoice>; // by company, for new medicines
}

// Lines each with their own vendor: one request per vendor.
export interface SplitRequestPayload {
  doctorId?: string;
  from?: string;
  to?: string;
  items: ((CreateVendorOrderPayload['items'][number] & { soldQty?: number }) & { vendorId?: string })[];
  note?: string;
  clientRequestId: string;
}

export interface CreatePurchaseRequestPayload {
  doctorId: string;
  from: string;
  to: string;
  items: { medicineId: string; quantity: number; soldQty?: number; unit?: 'unit' | 'box' }[];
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

export interface DashboardTrendPoint {
  date: string; // first day of the bucket
  to?: string; // last day of the bucket (week / month)
  total: number;
  count: number;
}

export interface DashboardSummary {
  date: string; // = to
  from?: string;
  to?: string;
  days?: number;
  salesTotal: number;
  salesCount: number;
  // Refunds given on the day; net takings are salesTotal - returnsTotal.
  returnsTotal: number;
  returnsCount: number;
  sales: Sale[];
  salesLimited?: boolean; // only the newest sales are listed for a long period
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
  rejected?: DashboardRejected; // admin only
  last7Days: DashboardTrendPoint[];
  trend?: DashboardTrendPoint[];
  trendUnit?: 'day' | 'week' | 'month';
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

// Text printed on the sale bill; the admin edits it in Bill Settings.
export interface ReceiptSettings {
  name: string;
  address: string;
  phone: string;
  licence: string;
  footer: string;
  footerNote: string;
  showBatch: boolean;
  logo: string; // data URL of the picture above the shop name; '' = none
  layout: BillLayout; // where each part of the bill goes (Bill Settings)
  maxDiscountPercent: number; // the highest POS discount, % of the bill
  updatedAt?: string | null;
  updatedBy?: { id: string; name: string } | null;
}

// A purchase request as its vendor sees it: no doctor, sales period or sold quantities.
export interface VendorOrder {
  id: string;
  requestNo: string;
  status: PurchaseRequestStatus;
  vendor: { id: string; name: string };
  note: string;
  // lastPrice (on a single order): what the pharmacy paid last time.
  items: (Omit<PurchaseRequestLine, 'soldQty'> & { lastPrice?: number })[];
  history: { status: PurchaseRequestStatus; at: string; by: { id: string; name: string } }[];
  orderedAt: string | null;
  orderBill?: OrderBill | null; // old bill, at our cost when sent
  bill?: VendorBill | null; // new bill, the vendor's
  payment?: VendorPayment | null;
  createdAt: string;
  updatedAt: string;
}

export type BillStatus = 'pending' | 'paid' | 'cancelled';

// A bill from the bill counter: waits at the cash counter until it is paid
// (then it is a sale) or cancelled. quantity: loose units; boxes: whole boxes.
export interface BillLine {
  medicineId: string;
  medicineName: string;
  company?: string;
  formula?: string;
  strength?: string;
  dosageForm?: string;
  quantity: number;
  boxes: number;
  packSize?: number;
  unitPrice: number;
  boxPrice?: number;
  lineTotal: number;
}

export interface Bill {
  id: string;
  billNo: string;
  status: BillStatus;
  createdAt: string;
  createdBy: { id: string; name: string };
  shiftId?: string;
  patient: { id: string; name: string; phone: string; identifier?: string } | null;
  doctor: { id: string; name: string } | null;
  items: BillLine[];
  subTotal: number;
  discountPercent?: number;
  discount?: number;
  total: number;
  paidAt?: string;
  paidBy?: { id: string; name: string };
  saleId?: string;
  invoiceNo?: string;
  cancelledAt?: string;
  cancelledBy?: { id: string; name: string };
}
