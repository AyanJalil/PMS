import type {
  DosageForm,
  PurchaseRequestStatus,
  UserRole,
} from '../types';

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
  ordered: { label: 'Ordered', className: 'bg-meta-5/15 text-meta-5' },
  received: { label: 'Received', className: 'bg-success/15 text-success' },
  cancelled: { label: 'Cancelled', className: 'bg-danger/15 text-danger' },
};
