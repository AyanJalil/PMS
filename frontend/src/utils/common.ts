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

/** Calendar days from `from` to `to` (now when left out): 1 = the next day. */
export const daysBetween = (from: string, to?: string | null) =>
  differenceInCalendarDays(to ? parseISO(to) : new Date(), parseISO(from));

/**
 * The day(s) a shift ran on: "31 Dec 2026", or "31 Dec 2026 – 01 Jan 2027"
 * when it went past midnight. An open shift runs until now.
 */
export const shiftDays = (openedAt: string, closedAt?: string | null) => {
  if (daysBetween(openedAt, closedAt) === 0) return formatDate(openedAt);
  const end = closedAt ? parseISO(closedAt) : new Date();
  const sameYear = parseISO(openedAt).getFullYear() === end.getFullYear();
  return `${formatDate(openedAt, sameYear ? 'dd MMM' : 'dd MMM yyyy')} – ${format(end, 'dd MMM yyyy')}`;
};

// One id per form submission; the API ignores a second request with the same
// id, so a double click or a retry cannot create two sales.
export const newRequestId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const medicineLabel = (m: {
  name: string;
  strength?: string;
  dosageForm?: string;
}) => [m.name, m.strength, m.dosageForm].filter(Boolean).join(' · ');


// Boxes. Stock is always counted in units; a medicine with a box size (2 or
// more units per box) can also be sold, ordered and received by the box.
export const hasBox = (m?: { packSize?: number | null } | null) => (m?.packSize ?? 0) >= 2;

// "2 box + 5" for a number of units; just the number without a box size.
export const packText = (units: number, packSize?: number | null) => {
  if (!packSize || packSize < 2) return `${units}`;
  const boxes = Math.floor(units / packSize);
  const rest = units % packSize;
  return [boxes ? `${boxes} box` : '', rest ? `${rest}` : ''].filter(Boolean).join(' + ') || '0';
};

// What a sale line was sold as: "2 box + 3" or "23".
export const lineQtyText = (l: { quantity: number; boxes?: number; packSize?: number }) => {
  if (!l.boxes) return `${l.quantity}`;
  const loose = l.quantity - l.boxes * (l.packSize ?? 0);
  return loose ? `${l.boxes} box + ${loose}` : `${l.boxes} box`;
};

// A purchase order line: quantity in boxes when ordered by the box.
export const byBox = (l: { packSize?: number | null }) => (l.packSize ?? 0) >= 2;
export const orderQtyText = (l: { quantity: number; packSize?: number | null }) =>
  byBox(l) ? `${l.quantity} box` : `${l.quantity}`;
export const orderUnits = (l: { quantity: number; packSize?: number | null }) =>
  l.quantity * (byBox(l) ? l.packSize! : 1);
