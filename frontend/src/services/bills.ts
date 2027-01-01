import { call, toQuery } from './config';
import type { Bill, BillStatus } from '../types';

// Bills from the bill counter, paid at the cash counter (pharmacy staff).

// status pending: the cash counter's queue, oldest first. mine: the user's own bills.
export const getBills = (params: { status?: BillStatus; mine?: boolean; from?: string; to?: string; search?: string } = {}) =>
  call<Bill[]>(`bills${toQuery({ ...params, mine: params.mine ? '1' : undefined })}`, 'get');

export const getBill = (id: string) => call<Bill>(`bills/${id}`, 'get');

// Send a bill to the cash counter: nothing is paid or taken from stock yet.
export const createBill = (payload: {
  patientId?: string | null;
  doctorId?: string | null;
  items: { medicineId: string; quantity: number; boxes?: number }[];
  discountPercent?: number;
  clientRequestId: string;
}) => call<Bill>('bills', 'post', payload);

export const cancelBill = (id: string) => call<Bill>(`bills/${id}/cancel`, 'post', {});
