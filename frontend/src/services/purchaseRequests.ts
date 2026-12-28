import { call, toQuery } from './config';
import type {
  CreatePurchaseRequestPayload,
  DoctorRequestSummary,
  PurchaseRequest,
  PurchaseRequestStatus,
} from '../types';

// Staff: every doctor with last month's sales and open requests.
export const getRequestDoctors = () =>
  call<DoctorRequestSummary[]>('purchase-requests/doctors', 'get');

// Doctors always get only their own.
export const getPurchaseRequests = (
  params: { doctorId?: string; status?: PurchaseRequestStatus | ''; search?: string } = {},
) => call<PurchaseRequest[]>(`purchase-requests${toQuery(params)}`, 'get');

export const getPurchaseRequest = (id: string) =>
  call<PurchaseRequest>(`purchase-requests/${id}`, 'get');

export const createPurchaseRequest = (payload: CreatePurchaseRequestPayload) =>
  call<PurchaseRequest>('purchase-requests', 'post', payload);

export const setPurchaseRequestStatus = (id: string, status: PurchaseRequestStatus) =>
  call<PurchaseRequest>(`purchase-requests/${id}/status`, 'put', { status });
