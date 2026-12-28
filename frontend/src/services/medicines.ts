import { call, toQuery } from './config';
import type {
  Medicine,
  MedicinePayload,
  ReceiveStockPayload,
  StockMovement,
} from '../types';

export type MedicineFilter =
  | 'all'
  | 'available'
  | 'low'
  | 'out'
  | 'near_expiry'
  | 'expired';

export type MedicineSearchField = 'any' | 'name' | 'company' | 'formula';

export const getMedicines = (
  params: {
    search?: string;
    filter?: MedicineFilter;
    field?: MedicineSearchField;
  } = {},
) => call<Medicine[]>(`medicines${toQuery(params)}`, 'get');

export const getMedicine = (id: string) =>
  call<Medicine>(`medicines/${id}`, 'get');

export const createMedicine = (payload: MedicinePayload) =>
  call<Medicine>('medicines', 'post', payload);

export const updateMedicine = (id: string, payload: MedicinePayload) =>
  call<Medicine>(`medicines/${id}`, 'put', payload);

export const receiveStock = (id: string, payload: ReceiveStockPayload) =>
  call<Medicine>(`medicines/${id}/receive`, 'post', payload);

export const getStockMovements = (id: string) =>
  call<StockMovement[]>(`medicines/${id}/movements`, 'get');
