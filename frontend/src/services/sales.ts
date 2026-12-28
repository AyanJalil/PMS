import { call, toQuery } from './config';
import type { CreateSalePayload, MedicineSalesReport, Sale } from '../types';

export const getSales = (
  params: { date?: string; from?: string; to?: string; search?: string; doctorId?: string } = {},
) => call<Sale[]>(`sales${toQuery(params)}`, 'get');

export const getMedicineSales = (params: { from: string; to: string; search?: string; company?: string }) =>
  call<MedicineSalesReport>(`sales/by-medicine${toQuery(params)}`, 'get');

export const getSale = (id: string) => call<Sale>(`sales/${id}`, 'get');

export const createSale = (payload: CreateSalePayload) =>
  call<Sale>('sales', 'post', payload);
