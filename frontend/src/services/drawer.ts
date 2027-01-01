import { call, toQuery } from './config';
import type { Counter, DrawerSession, Shift } from '../types';

// Shifts and their cash drawer (pharmacy staff).
// The shift the user works under: their own, or for an admin the cash counter.
export const getDrawer = () => call<DrawerSession | null>('drawer', 'get');

// Every open shift: the cash counter and the bill counters.
export const getOpenShifts = () => call<DrawerSession[]>('drawer/open', 'get');

// Shift records (closings), newest first.
export const getDrawerHistory = (params: { from?: string; to?: string } = {}) =>
  call<DrawerSession[]>(`drawer/history${toQuery(params)}`, 'get');

// Start a shift at the cash counter (with the cash in the drawer) or a bill counter.
export const openDrawer = (shift: Shift, openingCash: number, counter: Counter = 'cash') =>
  call<DrawerSession>('drawer/open', 'post', { shift, openingCash, counter });

export const addDrawerMove = (payload: { type: 'in' | 'out'; amount: number; note?: string; clientRequestId: string }) =>
  call<DrawerSession>('drawer/moves', 'post', payload);

// Close the shift: the cash counter with the cash counted; a bill counter with
// nothing to count. id: an admin closing a given open shift.
export const closeDrawer = (countedCash?: number, note?: string, id?: string) =>
  call<DrawerSession>('drawer/close', 'post', { countedCash, note, ...(id ? { id } : {}) });
