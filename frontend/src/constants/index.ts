import { DEFAULT_BILL_LAYOUT } from '../utils/billLayout';
import type {
  Counter,
  DosageForm,
  PurchaseRequestStatus,
  Shift,
  UserRole,
  ReceiptSettings,
  PaymentMethod,
  DrawerSummary,
  PurchaseRequestSource,
  VendorPaymentStatus,
} from '../types';

// Shifts the pharmacist picks when starting one at the POS.
export const SHIFT: Record<Shift, { label: string; className: string }> = {
  morning: { label: 'Morning shift', className: 'bg-warning/15 text-[#B45309]' },
  evening: { label: 'Evening shift', className: 'bg-[#4F46E5]/15 text-[#4F46E5]' },
};

export const COUNTER: Record<Counter, { label: string; short: string; className: string }> = {
  cash: { label: 'Cash counter', short: 'Cash', className: 'bg-success/15 text-success' },
  bill: { label: 'Bill counter', short: 'Bill', className: 'bg-primary/10 text-primary' },
};
// Shifts from before counters have none: they were cash counters.
export const counterOf = (s?: { counter?: Counter } | null): Counter => s?.counter ?? 'cash';

export const ROLE: Record<UserRole, { label: string; description: string; className: string }> = {
  admin: {
    label: 'Admin',
    description: 'Pharmacy work and user management',
    className: 'bg-[#7C3AED]/15 text-[#7C3AED]',
  },
  pharmacist: {
    label: 'Pharmacist',
    description: 'Inventory, sales, dispensing and patients',
    className: 'bg-primary/15 text-primary-dark',
  },
  doctor: {
    label: 'Doctor',
    description: 'Doctor portal: catalogue, orders and requests',
    className: 'bg-meta-5/15 text-meta-5',
  },
  vendor: {
    label: 'Vendor',
    description: 'Supplier: sees the orders sent to them and marks them dispatched',
    className: 'bg-[#EA580C]/15 text-[#C2410C]',
  },
};

// Stock expiring within this many days is flagged as "near expiry".
export const NEAR_EXPIRY_DAYS = 90;

export const DOSAGE_FORMS: DosageForm[] = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Suspension',
  'Injection',
  'Drops',
  'Cream',
  'Ointment',
  'Inhaler',
  'Sachet',
  'Other',
];

export const REQUEST_STATUS: Record<
  PurchaseRequestStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Pending', className: 'bg-warning/15 text-[#B45309]' },
  approved: { label: 'Approved', className: 'bg-meta-5/15 text-meta-5' },
  ordered: { label: 'Sent to vendor', className: 'bg-meta-5/15 text-meta-5' },
  accepted: { label: 'Accepted', className: 'bg-[#0891B2]/15 text-[#0891B2]' },
  dispatched: { label: 'Dispatched', className: 'bg-[#4F46E5]/15 text-[#4F46E5]' },
  received: { label: 'Received', className: 'bg-success/15 text-success' },
  cancelled: { label: 'Cancelled', className: 'bg-danger/15 text-danger' },
};

export const VENDOR_PAYMENT: Record<VendorPaymentStatus, { label: string; className: string }> = {
  pending: { label: 'Payment pending', className: 'bg-warning/15 text-[#B45309]' },
  paid: { label: 'Paid', className: 'bg-success/15 text-success' },
};

// Status tabs for each kind of purchase request, in flow order.
export const REQUEST_FLOW: Record<PurchaseRequestSource, PurchaseRequestStatus[]> = {
  staff: ['pending', 'ordered', 'accepted', 'dispatched', 'received', 'cancelled'],
  doctor: ['pending', 'approved', 'received', 'cancelled'],
};

// Bill text used until the admin saves their own in Bill Settings
// (the same defaults as the backend).
export const RECEIPT_DEFAULTS: ReceiptSettings = {
  name: 'Pharmacy',
  address: '',
  phone: '',
  licence: '',
  footer: 'Thank you! Get well soon.',
  footerNote: 'Please keep this receipt for returns.',
  showBatch: true,
  logo: '',
  layout: DEFAULT_BILL_LAYOUT,
  maxDiscountPercent: 10,
};

// How a customer can pay. key: the hotkey in the POS payment box.
export const PAYMENT_METHOD: Record<PaymentMethod, { label: string; key: string; className: string }> = {
  cash: { label: 'Cash', key: 'C', className: 'bg-success/10 text-success' },
  card: { label: 'Card', key: 'K', className: 'bg-meta-5/10 text-meta-5' },
  easypaisa: { label: 'Easypaisa', key: 'E', className: 'bg-[#16A34A]/10 text-[#15803D]' },
  jazzcash: { label: 'JazzCash', key: 'J', className: 'bg-[#DC2626]/10 text-[#B91C1C]' },
  bank: { label: 'Bank transfer', key: 'B', className: 'bg-[#4F46E5]/10 text-[#4F46E5]' },
};
export const PAYMENT_METHODS = Object.keys(PAYMENT_METHOD) as PaymentMethod[];
export const methodOf = (p?: { method?: PaymentMethod } | null): PaymentMethod => p?.method ?? 'cash';

// Sales of a shift that did not go into the drawer (card, wallets, bank).
export const cashSalesOf = (s: DrawerSummary) => s.cashSalesTotal ?? s.salesTotal;
export const nonCashOf = (s: DrawerSummary) =>
  PAYMENT_METHODS.filter((m) => m !== 'cash' && (s.byMethod?.[m] ?? 0) > 0).map((m) => ({
    method: m,
    label: PAYMENT_METHOD[m].label,
    total: s.byMethod![m]!,
  }));
