import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import Modal from '../../components/Dialog/Modal';
import ShiftReport, { differenceText } from '../../components/ShiftReport';
import { COUNTER, SHIFT, cashSalesOf, counterOf, nonCashOf } from '../../constants';
import { addDrawerMove, closeDrawer, getDrawer } from '../../services/drawer';
import { daysBetween, formatDateTime, formatMoney, newRequestId } from '../../utils/common';
import type { DrawerSession } from '../../types';

// The open shift and its cash drawer: what should be in the drawer now, cash
// put in or taken out, and closing the shift with the cash counted. The
// closing is the shift's record: it can be printed straight away, and the
// next shift can start only after it.
//
//   expected = opening + sales - refunds + cash in - cash out

interface ShiftDialogProps {
  isOpen: boolean;
  close: () => void;
  onChanged: (session: DrawerSession | null) => void;
}

type Mode = 'in' | 'out' | 'close';

const Row = ({
  label,
  value,
  strong = false,
  tone = '',
}: {
  label: string;
  value: string;
  strong?: boolean;
  tone?: string;
}) => (
  <div
    className={`flex justify-between py-1 ${strong ? 'text-base font-bold text-black dark:text-white' : 'text-sm'}`}
  >
    <span className={strong ? '' : 'text-body'}>{label}</span>
    <span className={`tabular-nums ${tone}`}>{value}</span>
  </div>
);

const ShiftDialog = ({ isOpen, close, onChanged }: ShiftDialogProps) => {
  const [session, setSession] = useState<DrawerSession | null>(null);
  const [closed, setClosed] = useState<DrawerSession | null>(null); // just closed: its record
  const [mode, setMode] = useState<Mode>('close');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(newRequestId());
  const amountRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const res = await getDrawer();
    if (!res.success) return;
    setSession(res.data);
    onChanged(res.data);
  };

  useEffect(() => {
    if (!isOpen) return;
    setClosed(null);
    setMode('close');
    setAmount('');
    setNote('');
    load();
  }, [isOpen]);

  const pick = (m: Mode) => {
    setMode(m);
    setAmount('');
    setNote('');
    requestId.current = newRequestId();
    setTimeout(() => amountRef.current?.focus(), 30);
  };

  const num = amount.trim() === '' ? NaN : Number(amount);
  const amountBad = !Number.isFinite(num) || num < 0;

  const isBill = counterOf(session) === 'bill';

  // A bill counter closes with nothing to count.
  const closeBill = async () => {
    if (saving || !session) return;
    setSaving(true);
    const res = await closeDrawer(undefined, note.trim() || undefined);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Shift closed');
    setClosed(res.data);
    setSession(null);
    onChanged(null);
  };

  const submit = async () => {
    if (saving || !session) return;
    if (isBill) return closeBill();
    if (amountBad) {
      toast.error('Type an amount');
      return;
    }
    if (mode === 'out' && !note.trim()) {
      toast.error('Say what the cash was taken out for');
      return;
    }
    setSaving(true);
    const res =
      mode === 'close'
        ? await closeDrawer(num, note.trim() || undefined)
        : await addDrawerMove({
            type: mode,
            amount: num,
            note: note.trim() || undefined,
            clientRequestId: requestId.current,
          });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Saved');
    setAmount('');
    setNote('');
    requestId.current = newRequestId();
    if (mode === 'close') {
      setClosed(res.data);
      setSession(null);
      onChanged(null);
    } else {
      setSession(res.data);
      onChanged(res.data);
    }
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };

  const s = session?.summary;
  const diff =
    mode === 'close' && !amountBad && s
      ? Math.round((num - s.expectedCash) * 100) / 100
      : null;

  return (
    <>
      {/* The record prints from outside the dialog (dialogs never print). */}
      {closed &&
        createPortal(
          <div className="print-only">
            <ShiftReport session={closed} />
          </div>,
          document.body,
        )}
      <Modal
        isOpen={isOpen}
        close={close}
        title={
          closed
            ? 'Shift closed'
            : session
              ? `${SHIFT[session.shift].label} · ${COUNTER[counterOf(session)].label} · ${session.openedBy.name}`
              : 'Shift'
        }
        subtitle={
          closed
            ? 'This record is saved under Shift Closings'
            : session
              ? `Started ${formatDateTime(session.openedAt)}${daysBetween(session.openedAt) > 0 ? ' · ran past midnight' : ''}`
              : undefined
        }
        size="lg"
      >
        {closed ? (
          <div
            className="flex flex-col gap-5"
            onKeyDown={(e) => {
              if (e.key === 'p' || e.key === 'P') {
                e.preventDefault();
                window.print();
              }
            }}
          >
            <ShiftReport session={closed} />
            <div className="flex justify-center gap-3">
              <button className="btn-outline" onClick={() => window.print()}>
                Print <kbd className="kbd ml-1">P</kbd>
              </button>
              <button autoFocus className="btn-primary" onClick={close}>
                Done <kbd className="kbd ml-1">Enter</kbd>
              </button>
            </div>
          </div>
        ) : !session ? (
          <p className="py-8 text-center text-sm text-body">
            No shift is open.
          </p>
        ) : isBill ? (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div>
              <Row label="Bills sent" value={String(s!.billsCount ?? 0)} />
              <Row label="Paid at the cash counter" value={String(s!.billsPaid ?? 0)} tone="text-success" />
              <Row label="Still waiting" value={String(s!.billsPending ?? 0)} />
              <Row label="Cancelled" value={String(s!.billsCancelled ?? 0)} tone="text-danger" />
              <div className="mt-2 border-t-2 border-black pt-2 dark:border-white">
                <Row label="Bills total" value={formatMoney(s!.billsTotal ?? 0)} strong />
              </div>
              <p className="mt-3 text-xs text-body">
                The bill counter has no drawer: the money is with the cash counter.
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <div>
                <label className="label">Note (optional)</label>
                <input
                  autoFocus
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={onEnter}
                />
              </div>
              <button className="btn-danger" onClick={closeBill} disabled={saving}>
                {saving ? 'Saving…' : 'Close shift'} <kbd className="kbd ml-1">Enter</kbd>
              </button>
              <p className="text-xs text-body">
                {s!.billsPending
                  ? `${s!.billsPending} bill(s) still wait at the cash counter; they stay payable after you close.`
                  : 'After closing, start a new shift to make bills again.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div>
              <Row
                label="Opening cash"
                value={formatMoney(session.openingCash)}
              />
              <Row
                label={nonCashOf(s!).length ? 'Cash sales' : `Sales (${s!.salesCount})`}
                value={`+ ${formatMoney(cashSalesOf(s!))}`}
              />
              <Row
                label={`Refunds (${s!.refundsCount})`}
                value={`− ${formatMoney(s!.refundsTotal)}`}
                tone="text-danger"
              />
              <Row label="Cash in" value={`+ ${formatMoney(s!.cashIn)}`} />
              <Row
                label="Cash out"
                value={`− ${formatMoney(s!.cashOut)}`}
                tone="text-danger"
              />
              <div className="mt-2 border-t-2 border-black pt-2 dark:border-white">
                <Row
                  label="Should be in the drawer"
                  value={formatMoney(s!.expectedCash)}
                  strong
                />
              </div>
              {nonCashOf(s!).length > 0 && (
                <div className="mt-3 rounded-md bg-gray-2 px-3 py-2 text-sm dark:bg-meta-4">
                  <p className="text-xs font-semibold uppercase text-bodydark2">
                    Not in the drawer
                  </p>
                  {nonCashOf(s!).map((x) => (
                    <Row key={x.method} label={x.label} value={formatMoney(x.total)} />
                  ))}
                  <Row
                    label={`All sales (${s!.salesCount})`}
                    value={formatMoney(s!.salesTotal)}
                    strong
                  />
                </div>
              )}
              {session.moves.length > 0 && (
                <div className="mt-4">
                  <p className="mb-1 text-xs font-semibold uppercase text-bodydark2">
                    Cash in / out
                  </p>
                  <ul className="max-h-36 overflow-y-auto text-xs">
                    {[...session.moves].reverse().map((m, i) => (
                      <li
                        key={i}
                        className="flex justify-between gap-2 border-b border-stroke py-1 dark:border-strokedark"
                      >
                        <span className="text-body">
                          {formatDateTime(m.at)} · {m.by.name}
                          {m.note ? ` · ${m.note}` : ''}
                        </span>
                        <span
                          className={
                            m.type === 'out' ? 'text-danger' : 'text-success'
                          }
                        >
                          {m.type === 'out' ? '−' : '+'} {formatMoney(m.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['close', 'Close shift'],
                    ['in', 'Cash in'],
                    ['out', 'Cash out'],
                  ] as [Mode, string][]
                ).map(([m, label]) => (
                  <button
                    key={m}
                    className={
                      mode === m ? 'btn-primary btn-sm' : 'btn-outline btn-sm'
                    }
                    onClick={() => pick(m)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div>
                <label className="label">
                  {mode === 'close'
                    ? 'Cash counted in the drawer'
                    : mode === 'out'
                      ? 'Amount taken out'
                      : 'Amount put in'}
                </label>
                <input
                  ref={amountRef}
                  autoFocus
                  type="number"
                  min={0}
                  step="any"
                  className="input py-3 text-lg"
                  value={amount}
                  placeholder={mode === 'close' ? String(s!.expectedCash) : ''}
                  onChange={(e) => setAmount(e.target.value)}
                  onKeyDown={onEnter}
                />
              </div>
              {diff !== null && (
                <p
                  className={`text-sm font-semibold ${diff === 0 ? 'text-success' : 'text-danger'}`}
                >
                  {differenceText(diff)}
                </p>
              )}
              <div>
                <label className="label">
                  {mode === 'out' ? 'Reason *' : 'Note (optional)'}
                </label>
                <input
                  className="input"
                  value={note}
                  placeholder={
                    mode === 'out'
                      ? 'e.g. Tea, bank deposit'
                      : mode === 'in'
                        ? 'e.g. Change float'
                        : ''
                  }
                  onChange={(e) => setNote(e.target.value)}
                  onKeyDown={onEnter}
                />
              </div>
              <button
                className={mode === 'close' ? 'btn-danger' : 'btn-primary'}
                onClick={submit}
                disabled={
                  saving || amountBad || (mode === 'out' && !note.trim())
                }
              >
                {saving
                  ? 'Saving…'
                  : mode === 'close'
                    ? 'Close shift'
                    : mode === 'out'
                      ? 'Take out'
                      : 'Put in'}{' '}
                <kbd className="kbd ml-1">Enter</kbd>
              </button>
              {mode === 'close' && (
                <p className="text-xs text-body">
                  After closing, sales stop until the next shift is started.
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};

export default ShiftDialog;
