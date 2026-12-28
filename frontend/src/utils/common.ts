import { format, parseISO, differenceInCalendarDays } from 'date-fns';

export const removeToken = () => {
  localStorage.removeItem('auth-storage');
  window.location.replace('/');
};

export function capitalizeFirstLetter(string: string) {
  return string?.charAt(0)?.toUpperCase() + string?.slice(1);
}

export const formatMoney = (value: number) =>
  `Rs ${Number(value || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const formatDate = (value?: string | null, pattern = 'dd MMM yyyy') => {
  if (!value) return '—';
  try {
    return format(parseISO(value), pattern);
  } catch {
    return value;
  }
};

export const formatDateTime = (value?: string | null) =>
  formatDate(value, 'dd MMM yyyy, hh:mm a');

export const todayISO = () => format(new Date(), 'yyyy-MM-dd');

export const daysUntil = (date: string) =>
  differenceInCalendarDays(parseISO(date), new Date());

// One id per form submission; the API ignores a second request with the same
// id, so a double click or a retry cannot create two sales.
export const newRequestId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const medicineLabel = (m: {
  name: string;
  strength?: string;
  dosageForm?: string;
}) => [m.name, m.strength, m.dosageForm].filter(Boolean).join(' · ');

