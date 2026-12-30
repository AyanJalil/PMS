import { REQUEST_STATUS, VENDOR_PAYMENT } from '../constants';
import type { PurchaseRequestStatus, VendorPaymentStatus } from '../types';

export const RequestStatusBadge = ({ status }: { status: PurchaseRequestStatus }) => {
  const s = REQUEST_STATUS[status] ?? { label: status, className: 'bg-gray text-body' };
  return <span className={`badge ${s.className}`}>{s.label}</span>;
};

export const PaymentStatusBadge = ({ status }: { status: VendorPaymentStatus }) => {
  const s = VENDOR_PAYMENT[status];
  return <span className={`badge ${s.className}`}>{s.label}</span>;
};

// Stock level of a medicine, as the doctor catalogue and sale screens show it.
export const StockBadge = ({
  availableQty,
  isLowStock,
}: {
  availableQty: number;
  isLowStock: boolean;
}) =>
  availableQty === 0 ? (
    <span className="badge bg-danger/15 text-danger">Out of stock</span>
  ) : isLowStock ? (
    <span className="badge bg-warning/15 text-[#B45309]">Low · {availableQty}</span>
  ) : (
    <span className="badge bg-success/15 text-success">{availableQty} in stock</span>
  );
