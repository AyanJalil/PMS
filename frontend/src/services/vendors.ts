import { call, toQuery } from './config';
import type { VendorMedicineRow, VendorOptions } from '../types';

// Admin only: vendors' companies, price lists and defaults.

export const getVendorMedicines = (params: { vendorId?: string; company?: string; formula?: string; search?: string } = {}) =>
  call<VendorMedicineRow[]>(`vendors/medicines${toQuery(params)}`, 'get');

// For a new purchase request: each medicine's vendors and the one picked.
export const getVendorOptions = (medicineIds: string[], companies: string[] = []) =>
  call<VendorOptions>(
    `vendors/options${toQuery({ medicineIds: medicineIds.join(','), companies: companies.join(',') })}`,
    'get',
  );

export const setVendorCompanies = (vendorId: string, companies: string[]) =>
  call<{ id: string; companies: string[] }>(`vendors/${vendorId}/companies`, 'put', { companies });

// price per unit; null clears it.
export const setVendorPrices = (vendorId: string, prices: { medicineId: string; price: number | null }[]) =>
  call(`vendors/${vendorId}/prices`, 'put', { prices });

export const setVendorDefault = (vendorId: string, medicineId: string, isDefault: boolean) =>
  call(`vendors/${vendorId}/default`, 'put', { medicineId, isDefault });
