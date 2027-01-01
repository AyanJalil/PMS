import { call, toQuery } from './config';
import type {
  CreatePurchaseRequestPayload,
  CreateVendorOrderPayload,
  DispatchLine,
  SplitRequestPayload,
  DoctorRequestSummary,
  PurchaseRequest,
  PurchaseRequestSource,
  PurchaseRequestStatus,
  VendorOrder,
  VendorPaymentStatus,
} from '../types';

// Staff: every doctor with last month's sales and open requests.
export const getRequestDoctors = () =>
  call<DoctorRequestSummary[]>('purchase-requests/doctors', 'get');

// Doctors always get only their own.
export const getPurchaseRequests = (
  params: {
    doctorId?: string;
    vendorId?: string;
    source?: PurchaseRequestSource;
    payment?: VendorPaymentStatus | '';
    status?: PurchaseRequestStatus | '';
    search?: string;
  } = {},
) => call<PurchaseRequest[]>(`purchase-requests${toQuery(params)}`, 'get');

export const getPurchaseRequest = (id: string) =>
  call<PurchaseRequest>(`purchase-requests/${id}`, 'get');

export const createPurchaseRequest = (payload: CreatePurchaseRequestPayload) =>
  call<PurchaseRequest>('purchase-requests', 'post', payload);

// Admin: an order by hand (picked or new medicines), sent straight to the vendor.
export const createVendorOrder = (payload: CreateVendorOrderPayload) =>
  call<PurchaseRequest>('purchase-requests', 'post', payload);

// Admin: each line with its own vendor, one request (or order) per vendor.
export const createSplitRequests = (payload: SplitRequestPayload) =>
  call<PurchaseRequest[]>('purchase-requests/split', 'post', payload);

// vendorId: needed to mark it ordered (the vendor it is sent to).
export const setPurchaseRequestStatus = (id: string, status: PurchaseRequestStatus, vendorId?: string) =>
  call<PurchaseRequest>(`purchase-requests/${id}/status`, 'put', { status, vendorId });

// Receive a vendor order: the bill's prices become the purchase cost;
// prices: new sale prices; updateStock: stock on the shelf takes the new cost;
// stock: the lines put into the inventory; paid: false leaves the payment pending. A doctor's request is received with
// setPurchaseRequestStatus.
export const receivePurchaseRequest = (
  id: string,
  // packPrice: box sale price; null = units per box x sale price; left out = unchanged.
  body: {
    prices: { medicineId: string; salePrice?: number; packPrice?: number | null }[];
    updateStock: boolean;
    paid: boolean;
    stock: StockInLine[];
  },
) => call<PurchaseRequest>(`purchase-requests/${id}/status`, 'put', { status: 'received', ...body });

// Each bill line received into the stock: quantity (boxes on a line ordered by the box), expiry, batch no. (empty: the order number).
export type StockInLine = { medicineId: string; quantity: number; expiryDate: string; batchNo?: string };

// A vendor order received before receiving added stock: put it into the stock once.
export const addRequestStock = (id: string, stock: StockInLine[]) =>
  call<PurchaseRequest>(`purchase-requests/${id}/stock`, 'post', { stock });

// A received vendor order whose bill was left unpaid.
export const markRequestPaid = (id: string) =>
  call<PurchaseRequest>(`purchase-requests/${id}/payment`, 'put', { paid: true });

// Vendor portal: the orders sent to this vendor.
export const getVendorOrders = (params: { status?: PurchaseRequestStatus | ''; search?: string } = {}) =>
  call<VendorOrder[]>(`purchase-requests${toQuery(params)}`, 'get');
export const getVendorOrder = (id: string) => call<VendorOrder>(`purchase-requests/${id}`, 'get');
export const acceptVendorOrder = (id: string) =>
  call<VendorOrder>(`purchase-requests/${id}/status`, 'put', { status: 'accepted' });
// Dispatch with the bill: the vendor's price for every line.
export const dispatchVendorOrder = (id: string, bill: DispatchLine[]) =>
  call<VendorOrder>(`purchase-requests/${id}/status`, 'put', { status: 'dispatched', bill });
