import { call, toQuery } from './config';
import type { CreateReturnPayload, CreateSalePayload, MedicineSalesReport, Sale } from '../types';

export const getSales = (
  // soldBy 'me': the signed-in user's own sales (a pharmacist's My Sales).
  params: { date?: string; from?: string; to?: string; search?: string; doctorId?: string; paymentMethod?: string; soldBy?: string } = {},
) => call<Sale[]>(`sales${toQuery(params)}`, 'get');

export const getMedicineSales = (params: { from: string; to: string; search?: string; company?: string }) =>
  call<MedicineSalesReport>(`sales/by-medicine${toQuery(params)}`, 'get');

export const getSale = (id: string) => call<Sale>(`sales/${id}`, 'get');

// A preview of the next invoice number, for the sale screen.
export const getNextInvoiceNo = () => call<{ invoiceNo: string }>('sales/next-number', 'get');

export const createSale = (payload: CreateSalePayload) =>
  call<Sale>('sales', 'post', payload);

// A customer return against an invoice; resolves to the updated invoice.
export const createReturn = (saleId: string, payload: CreateReturnPayload) =>
  call<Sale>(`sales/${saleId}/returns`, 'post', payload);
