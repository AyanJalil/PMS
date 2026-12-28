import { endOfMonth, format, startOfMonth, subDays, subMonths } from 'date-fns';

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

export type PeriodKey = 'this_month' | 'last_month' | 'last_30' | 'last_90' | 'custom';

export const PERIODS: { key: Exclude<PeriodKey, 'custom'>; label: string }[] = [
  { key: 'last_month', label: 'Last month' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_30', label: 'Last 30 days' },
  { key: 'last_90', label: 'Last 3 months' },
];

export const periodRange = (key: Exclude<PeriodKey, 'custom'>, now = new Date()) => {
  switch (key) {
    case 'this_month':
      return { from: ymd(startOfMonth(now)), to: ymd(now) };
    case 'last_month': {
      const prev = subMonths(now, 1);
      return { from: ymd(startOfMonth(prev)), to: ymd(endOfMonth(prev)) };
    }
    case 'last_30':
      return { from: ymd(subDays(now, 29)), to: ymd(now) };
    case 'last_90':
      return { from: ymd(subDays(now, 89)), to: ymd(now) };
  }
};
