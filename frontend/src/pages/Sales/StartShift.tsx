import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { CheckCircleIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import { SHIFT } from '../../constants';
import { getDrawerHistory, openDrawer } from '../../services/drawer';
import { formatDateTime, formatMoney } from '../../utils/common';
import type { DrawerSession, Shift } from '../../types';

// Shown on the POS when there is no shift this user can work in: either start
// one (pick morning or evening, type the cash already in the drawer), or wait
// until the shift someone else left open is closed.

interface StartShiftProps {
  open: DrawerSession | null; // a shift that is open but not this user's
  onStarted: (s: DrawerSession) => void;
}

const SHIFTS: { key: Shift; icon: typeof SunIcon; hotkey: string }[] = [
  { key: 'morning', icon: SunIcon, hotkey: 'M' },
  { key: 'evening', icon: MoonIcon, hotkey: 'E' },
];

const StartShift = ({ open, onStarted }: StartShiftProps) => {
  const [shift, setShift] = useState<Shift>(() =>
    new Date().getHours() < 15 ? 'morning' : 'evening',
  );
  const [cash, setCash] = useState('');
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<DrawerSession | null>(null);
  const cashRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) return;
    getDrawerHistory().then((res) => {
      if (!res.success) return;
      const closed = res.data.find((h) => h.status === 'closed') ?? null;
      setLast(closed);
      if (closed?.countedCash != null) setCash(String(closed.countedCash));
    });
    setTimeout(() => cashRef.current?.select(), 50);
  }, [open]);

  const num = cash.trim() === '' ? 0 : Number(cash);
  const bad = !Number.isFinite(num) || num < 0;

  const start = async () => {
    if (saving || bad) return;
    setSaving(true);
    const res = await openDrawer(shift, num);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Shift started');
    onStarted(res.data);
  };
  const startRef = useRef(start);
  startRef.current = start;

  const pick = (k: Shift) => {
    setShift(k);
    cashRef.current?.focus();
  };

  // M / E pick the shift and Enter starts it, wherever the focus is on the page.
  useEffect(() => {
    if (open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      const typing =
        t && t !== cashRef.current && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
      if (typing) return;
      const k = e.key.toLowerCase();
      if (k === 'm' || k === 'e') {
        e.preventDefault();
        pick(k === 'm' ? 'morning' : 'evening');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        startRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (open)
    return (
      <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
        <p className="text-lg font-semibold text-black dark:text-white">
          {open.openedBy.name}’s {SHIFT[open.shift].label.toLowerCase()} is
          still open
        </p>
        <p className="mt-2 text-sm text-body">
          Started {formatDateTime(open.openedAt)}. It has to be closed — by{' '}
          {open.openedBy.name} or an admin — before your shift can start.
        </p>
      </div>
    );

  return (
    <div className="card mx-auto mt-10 max-w-lg p-8">
      <h3 className="text-xl font-semibold text-black dark:text-white">
        Start your shift
      </h3>
      <p className="mt-1 text-sm text-body">
        Sales start once your shift is open. Close it at the end to save the
        record.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3">
        {SHIFTS.map(({ key, icon: Icon, hotkey }) => (
          <button
            key={key}
            type="button"
            onClick={() => pick(key)}
            aria-pressed={shift === key}
            className={`flex items-center justify-center gap-2 rounded-lg border-2 px-4 py-4 text-base font-semibold ${
              shift === key
                ? 'border-primary bg-primary-light/50 text-primary-dark ring-2 ring-primary/30'
                : 'border-stroke text-body hover:border-primary/50 dark:border-strokedark'
            }`}
          >
            {shift === key ? (
              <CheckCircleIcon className="h-6 w-6" />
            ) : (
              <Icon className="h-6 w-6" />
            )}{' '}
            {SHIFT[key].label} <kbd className="kbd">{hotkey}</kbd>
          </button>
        ))}
      </div>

      <label className="label mt-5">Cash already in the drawer</label>
      <input
        ref={cashRef}
        autoFocus
        type="number"
        min={0}
        step="any"
        className={`input py-3 text-lg ${cash && bad ? 'input-error' : ''}`}
        value={cash}
        placeholder="0"
        onChange={(e) => setCash(e.target.value)}
      />
      <p className="mt-1 text-xs text-body">
        After the shift starts, the drawer balance is on the POS (Drawer button,
        F9) and in the top bar.
      </p>
      {last && (
        <p className="mt-2 text-xs text-body">
          Last shift: {SHIFT[last.shift].label} by{' '}
          {last.closedBy?.name ?? last.openedBy.name}, closed{' '}
          {formatDateTime(last.closedAt)} with{' '}
          {formatMoney(last.countedCash ?? 0)} counted.
        </p>
      )}

      <button
        className="btn-primary mt-5 w-full py-3 text-base"
        onClick={start}
        disabled={saving || bad}
      >
        {saving ? 'Starting…' : `Start ${SHIFT[shift].label.toLowerCase()}`}{' '}
        <kbd className="kbd ml-2">Enter</kbd>
      </button>
    </div>
  );
};

export default StartShift;
