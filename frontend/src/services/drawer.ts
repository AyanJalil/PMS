import { call, toQuery } from './config';
import type { DrawerSession, Shift } from '../types';

// Shifts and their cash drawer (pharmacy staff).
export const getDrawer = () => call<DrawerSession | null>('drawer', 'get');

// Shift records (closings), newest first.
export const getDrawerHistory = (params: { from?: string; to?: string } = {}) =>
  call<DrawerSession[]>(`drawer/history${toQuery(params)}`, 'get');

// Start a shift.
export const openDrawer = (shift: Shift, openingCash: number) =>
  call<DrawerSession>('drawer/open', 'post', { shift, openingCash });

export const addDrawerMove = (payload: { type: 'in' | 'out'; amount: number; note?: string; clientRequestId: string }) =>
  call<DrawerSession>('drawer/moves', 'post', payload);

// Close the shift with the cash counted.
export const closeDrawer = (countedCash: number, note?: string) =>
  call<DrawerSession>('drawer/close', 'post', { countedCash, note });
