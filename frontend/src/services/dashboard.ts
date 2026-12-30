import { call, toQuery } from './config';
import type { DashboardSummary } from '../types';

// One day (from === to) or a period of up to two years.
export const getDashboardSummary = (from?: string, to?: string) =>
  call<DashboardSummary>(`dashboard/summary${toQuery({ from, to })}`, 'get');
