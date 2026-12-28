import { call, toQuery } from './config';
import type { DashboardSummary } from '../types';

export const getDashboardSummary = (date?: string) =>
  call<DashboardSummary>(`dashboard/summary${toQuery({ date })}`, 'get');
