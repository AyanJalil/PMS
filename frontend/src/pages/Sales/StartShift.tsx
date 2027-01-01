import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { BanknotesIcon, CheckCircleIcon, DocumentTextIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline';
import { COUNTER, SHIFT, counterOf } from '../../constants';
import { getDrawerHistory, getOpenShifts, openDrawer } from '../../services/drawer';
import { formatDateTime, formatMoney } from '../../utils/common';
import type { Counter, DrawerSession, Shift } from '../../types';

// Shown on the POS when the user has no open shift: pick morning or evening
// and the counter. The cash counter has the drawer (type the cash already in
// it) and takes payment; only one can be open. A bill counter only makes
// bills and sends them to the cash counter; any number can be open.
//
//   M / E shift · C / B counter · Enter start

interface StartShiftProps {
  onStarted: (s: DrawerSession) => void;
}

const SHIFTS: { key: Shift; icon: typeof SunIcon; hotkey: string }[] = [
  { key: 'morning', icon: SunIcon, hotkey: 'M' },
  { key: 'evening', icon: MoonIcon, hotkey: 'E' },
];

const COUNTERS: { key: Counter; icon: typeof SunIcon; hotkey: string; hint: string }[] = [
  { key: 'cash', icon: BanknotesIcon, hotkey: 'C', hint: 'Takes payment, has the drawer' },
  { key: 'bill', icon: DocumentTextIcon, hotkey: 'B', hint: 'Makes bills for the cash counter' },
];

const pickClass = (on: boolean, off = false) =>
  `flex items-center justify-center gap-2 rounded-lg border-2 px-4 py-3 text-base font-semibold ${
    off
      ? 'cursor-not-allowed border-stroke text-body opacity-50 dark:border-strokedark'
      : on
        ? 'border-primary bg-primary-light/50 text-primary-dark ring-2 ring-primary/30'
        : 'border-stroke text-body hover:border-primary/50 dark:border-strokedark'
  }`;

const StartShift = ({ onStarted }: StartShiftProps) => {
  const [shift, setShift] = useState<Shift>(() =>
    new Date().getHours() < 15 ? 'morning' : 'evening',
  );
  const [counter, setCounter] = useState<Counter>('cash');
  // The cash counter someone else is on: then only a bill counter can start.
  const [cashBy, setCashBy] = useState<DrawerSession | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const [cash, setCash] = useState('');
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<DrawerSession | null>(null);
  const cashRef = useRef<HTMLInputElement>(null);
  const isCash = counter === 'cash';

  useEffect(() => {
    getOpenShifts().then((res) => {
      if (!res.success) return;
      const c = res.data.find((s) => counterOf(s) === 'cash') ?? null;
      setCashBy(c);
      setOpenCount(res.data.length);
      if (c) setCounter('bill');
    });
    getDrawerHistory().then((res) => {
      if (!res.success) return;
      const closed = res.data.find((h) => h.status === 'closed' && counterOf(h) === 'cash') ?? null;
      setLast(closed);
      if (closed?.countedCash != null) setCash(String(closed.countedCash));
    });
    setTimeout(() => cashRef.current?.select(), 50);
  }, []);

  const num = !isCash || cash.trim() === '' ? 0 : Number(cash);
  const bad = isCash && (!Number.isFinite(num) || num < 0);
  const cashTaken = isCash && !!cashBy;

  const start = async () => {
    if (saving || bad || cashTaken) return;
    setSaving(true);
    const res = await openDrawer(shift, num, counter);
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
  const pickCounter = (k: Counter) => {
    if (k === 'cash' && cashBy) {
      toast.info(`${cashBy.openedBy.name} is on the cash counter`, { toastId: 'cash-taken' });
      return;
    }
    setCounter(k);
    if (k === 'cash') setTimeout(() => cashRef.current?.select(), 30);
  };
  const pickCounterRef = useRef(pickCounter);
  pickCounterRef.current = pickCounter;

  // M / E pick the shift, C / B the counter and Enter starts it, wherever the
  // focus is on the page.
  useEffect(() => {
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
      } else if (k === 'c' || k === 'b') {
        e.preventDefault();
        pickCounterRef.current(k === 'c' ? 'cash' : 'bill');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        startRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="card mx-auto mt-8 max-w-lg p-8">
      <h3 className="text-xl font-semibold text-black dark:text-white">
        Start your shift
      </h3>
      <p className="mt-1 text-sm text-body">
        Pick the shift and where you sit. Close it at the end to save the
        record.
      </p>

      <p className="label mt-5">Shift</p>
      <div className="grid grid-cols-2 gap-3">
        {SHIFTS.map(({ key, icon: Icon, hotkey }) => (
          <button
            key={key}
            type="button"
            onClick={() => pick(key)}
            aria-pressed={shift === key}
            className={pickClass(shift === key)}
          >
            {shift === key ? <CheckCircleIcon className="h-6 w-6" /> : <Icon className="h-6 w-6" />}{' '}
            {SHIFT[key].label} <kbd className="kbd">{hotkey}</kbd>
          </button>
        ))}
      </div>

      <p className="label mt-5">Counter</p>
      <div className="grid grid-cols-2 gap-3">
        {COUNTERS.map(({ key, icon: Icon, hotkey, hint }) => {
          const off = key === 'cash' && !!cashBy;
          return (
            <button
              key={key}
              type="button"
              onClick={() => pickCounter(key)}
              aria-pressed={counter === key}
              aria-disabled={off}
              className={`${pickClass(counter === key, off)} flex-col !gap-1`}
            >
              <span className="flex items-center gap-2">
                {counter === key ? <CheckCircleIcon className="h-6 w-6" /> : <Icon className="h-6 w-6" />}
                {COUNTER[key].label} <kbd className="kbd">{hotkey}</kbd>
              </span>
              <span className="text-xs font-normal">
                {off ? `${cashBy!.openedBy.name} is on it` : hint}
              </span>
            </button>
          );
        })}
      </div>

      {isCash ? (
        <>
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
            After the shift starts, the drawer balance is on the POS (Drawer
            button, F9) and in the top bar. Bills from the bill counter wait
            under Pending bills (F3).
          </p>
          {last && (
            <p className="mt-2 text-xs text-body">
              Last cash counter: {SHIFT[last.shift].label} by{' '}
              {last.closedBy?.name ?? last.openedBy.name}, closed{' '}
              {formatDateTime(last.closedAt)} with{' '}
              {formatMoney(last.countedCash ?? 0)} counted.
            </p>
          )}
        </>
      ) : (
        <p className="mt-5 rounded-md bg-gray-2 px-4 py-3 text-sm text-body dark:bg-meta-4">
          {cashBy
            ? `Your bills go to ${cashBy.openedBy.name} at the cash counter, who takes the payment.`
            : 'No cash counter is open yet: your bills wait until someone starts it.'}{' '}
          You make the bill; the stock and money change when it is paid.
        </p>
      )}
      {openCount > 0 && (
        <p className="mt-2 text-xs text-body">
          {openCount} shift{openCount === 1 ? '' : 's'} open now.
        </p>
      )}

      <button
        className="btn-primary mt-5 w-full py-3 text-base"
        onClick={start}
        disabled={saving || bad || cashTaken}
      >
        {saving
          ? 'Starting…'
          : `Start ${SHIFT[shift].label.toLowerCase()} · ${COUNTER[counter].label.toLowerCase()}`}{' '}
        <kbd className="kbd ml-2">Enter</kbd>
      </button>
    </div>
  );
};

export default StartShift;
