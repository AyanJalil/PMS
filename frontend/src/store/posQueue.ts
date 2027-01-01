import { create } from 'zustand';
import type { Bill, Medicine, Patient, User } from '../types';

// Bills on hold at the POS, at the cash or the bill counter: several customers' bills open at once,
// one on screen and the others waiting. Kept in memory only, on purpose: a
// page refresh or logging out clears them. Leaving the POS for another page
// and coming back keeps them.

// qty: loose units; boxes: whole boxes (only for a medicine with a box size).
export type Line = { medicine: Medicine; qty: string; boxes: string };

export interface Slot {
  id: string;
  cart: Line[];
  doctor: User | null;
  patient: Patient | null;
  discText: string;
  bill: Bill | null; // a pending bill from the bill counter, opened here
}

export const MAX_SLOTS = 9;

let n = 0;
export const emptySlot = (): Slot => ({
  id: `slot-${Date.now()}-${++n}`,
  cart: [],
  doctor: null,
  patient: null,
  discText: '',
  bill: null,
});

export const isEmptySlot = (s: Slot) => s.cart.length === 0 && !s.bill;

interface PosQueue {
  userId: string | null; // whose queue it is: another user starts fresh
  slots: Slot[];
  active: number;
  // Replace the queue (slots and the one on screen).
  setQueue: (slots: Slot[], active: number) => void;
  // Save what is on screen into the active slot.
  saveActive: (data: Omit<Slot, 'id'>) => void;
  reset: (userId?: string | null) => void;
}

const usePosQueue = create<PosQueue>()((set) => ({
  userId: null,
  slots: [emptySlot()],
  active: 0,
  setQueue: (slots, active) => set({ slots, active }),
  saveActive: (data) =>
    set((q) => ({ slots: q.slots.map((s, i) => (i === q.active ? { ...s, ...data } : s)) })),
  reset: (userId = null) => set({ userId, slots: [emptySlot()], active: 0 }),
}));

export default usePosQueue;
