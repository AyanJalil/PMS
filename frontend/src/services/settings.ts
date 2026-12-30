import { call } from './config';
import type { ReceiptSettings } from '../types';

// The text on the printed sale bill: staff read it, the admin changes it.
export const getReceiptSettings = () =>
  call<ReceiptSettings>('settings/receipt', 'get');

export const updateReceiptSettings = (payload: Omit<ReceiptSettings, 'updatedAt' | 'updatedBy'>) =>
  call<ReceiptSettings>('settings/receipt', 'put', payload);
