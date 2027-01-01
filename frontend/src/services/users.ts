import { call, toQuery } from './config';
import type { ManagedUser, User, UserPayload, UserRole, VendorSummary } from '../types';

// Admin only.
export const getUsers = (params: { search?: string; role?: UserRole | '' } = {}) =>
  call<ManagedUser[]>(`users${toQuery({ search: params.search, role: params.role })}`, 'get');

export const createUser = (payload: UserPayload & { password: string }) =>
  call<ManagedUser>('users', 'post', payload);

export const updateUser = (id: string, payload: UserPayload) =>
  call<ManagedUser>(`users/${id}`, 'put', payload);

export const setUserPassword = (id: string, password: string) =>
  call(`users/${id}/password`, 'put', { password });

// Pharmacy staff: active doctors, to pick on a sale or a doctor record.
export const getDoctors = () => call<User[]>('users/doctors', 'get');

// Admin: vendor accounts with their order counts and bill totals.
export const getVendors = (search = '') => call<VendorSummary[]>(`users/vendors${toQuery({ search })}`, 'get');
