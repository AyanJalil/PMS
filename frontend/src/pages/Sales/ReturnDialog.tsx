import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { ArrowUturnLeftIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import useDebounce from '../../hooks/useDebounce';
import { createReturn, getSale, getSales } from '../../services/sales';
import { formatDateTime, formatMoney, newRequestId, todayISO } from '../../utils/common';
import type { Sale, SaleReturn } from '../../types';

// Customer return, all from the keyboard:
//   1. find the invoice: type its number, patient, phone or doctor (today's
//      sales are listed first), ↑/↓ and Enter;
//   2. type how many of each medicine came back (↑/↓ between lines, A = all),
//      Enter saves;
//   3. the refund is shown; P opens the invoice to print, Enter closes.
// Stock goes back into the batches the units were sold from.

interface ReturnDialogProps {
  isOpen: boolean;
  close: () => void;
}

const left = (l: Sale['items'][number]) => l.quantity - (l.returnedQty ?? 0);

const ReturnDialog = ({ isOpen, close }: ReturnDialogProps) => {
  const [step, setStep] = useState<'find' | 'items' | 'done'>('find');
  const [query, setQuery] = useState('');
  const debounced = useDebounce(query, 250);
  const [list, setList] = useState<Sale[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [sale, setSale] = useState<Sale | null>(null);
  const [qty, setQty] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; ret: SaleReturn } | null>(null);
  const requestId = useRef(newRequestId());
  const searchRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Fresh start each time it opens.
  useEffect(() => {
    if (!isOpen) return;
    setStep('find');
    setQuery('');
    setSale(null);
    setDone(null);
    setReason('');
    setHighlight(0);
  }, [isOpen]);

  // Invoices: today's by default, any day when searching.
  useEffect(() => {
    if (!isOpen || step !== 'find') return;
    let live = true;
    setLoadingList(true);
    const q = debounced.trim();
    getSales(q ? { search: q } : { date: todayISO() }).then((res) => {
      if (!live) return;
      setLoadingList(false);
      setList(res.success ? res.data.slice(0, 30) : []);
      setHighlight(0);
    });
    return () => {
      live = false;
    };
  }, [debounced, isOpen, step]);

  const pickSale = async (s: Sale | undefined) => {
    if (!s) return;
    const res = await getSale(s.id);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    if (res.data.items.every((l) => left(l) === 0)) {
      toast.info(`${res.data.invoiceNo} was already returned in full`);
      return;
    }
    setSale(res.data);
    setQty(res.data.items.map(() => ''));
    setReason('');
    requestId.current = newRequestId();
    setStep('items');
    const first = res.data.items.findIndex((l) => left(l) > 0);
    setTimeout(() => qtyRefs.current[first]?.select(), 50);
  };

  const qtyNum = (i: number) => (qty[i]?.trim() === '' ? 0 : Number(qty[i]));
  const lineError = (i: number) => {
    if (!sale) return '';
    const n = qtyNum(i);
    if (!Number.isInteger(n) || n < 0) return 'Whole number';
    if (n > left(sale.items[i])) return `Max ${left(sale.items[i])}`;
    return '';
  };
  const lineRefund = (i: number) => {
    const l = sale!.items[i];
    const n = qtyNum(i);
    if (lineError(i) || n === 0) return 0;
    // Returning all that is left refunds exactly what is left of the line.
    return n === left(l) ? l.lineTotal - (l.returnedTotal ?? 0) : n * l.unitPrice;
  };
  const refund = sale ? Math.round(sale.items.reduce((s, _, i) => s + lineRefund(i), 0) * 100) / 100 : 0;
  const units = sale ? sale.items.reduce((s, _, i) => s + (lineError(i) ? 0 : qtyNum(i)), 0) : 0;
  const hasError = !!sale && sale.items.some((_, i) => lineError(i));

  const setLine = (i: number, v: string) => setQty((q) => q.map((x, j) => (j === i ? v : x)));
  const returnAll = () => sale && setQty(sale.items.map((l) => (left(l) > 0 ? String(left(l)) : '')));

  const submit = async () => {
    if (!sale || saving) return;
    if (hasError) {
      toast.error('Check the return quantities');
      return;
    }
    if (units === 0) {
      toast.info('Type how many came back');
      return;
    }
    setSaving(true);
    const res = await createReturn(sale.id, {
      items: sale.items
        .map((l, i) => ({ medicineId: l.medicineId, quantity: qtyNum(i) }))
        .filter((x) => x.quantity > 0),
      reason: reason.trim() || undefined,
      clientRequestId: requestId.current,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      // Someone else may have returned from it meanwhile: show the latest.
      const fresh = await getSale(sale.id);
      if (fresh.success) setSale(fresh.data);
      return;
    }
    const ret = res.data.returns![res.data.returns!.length - 1];
    setDone({ sale: res.data, ret });
    setStep('done');
  };

  const printInvoice = () => done && window.open(`/invoice/${done.sale.id}?print=1`, '_blank');

  const onFindKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => Math.min(list.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickSale(list[highlight]);
    }
  };

  const onQtyKey = (i: number) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!sale) return;
    const open = sale.items.map((l, j) => (left(l) > 0 ? j : -1)).filter((j) => j >= 0);
    const at = open.indexOf(i);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = open[Math.max(0, Math.min(open.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
      qtyRefs.current[next]?.select();
    } else if (e.key === 'a' || e.key === 'A') {
      e.preventDefault();
      returnAll();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setStep('find');
      setTimeout(() => searchRef.current?.select(), 50);
    }
  };

  const title =
    step === 'find' ? 'Customer return' : step === 'items' ? `Return from ${sale?.invoiceNo}` : 'Return saved';
  const subtitle =
    step === 'find'
      ? 'Find the invoice the medicines were sold on'
      : step === 'items'
        ? 'Type how many of each came back'
        : undefined;

  return (
    <Modal isOpen={isOpen} close={close} title={title} subtitle={subtitle} size="lg">
      {step === 'find' && (
        <div className="flex flex-col gap-3">
          <div className="relative">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-bodydark2" />
            <input
              ref={searchRef}
              autoFocus
              className="input py-3 pl-10 text-lg"
              placeholder="Invoice number, patient, phone or doctor"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onFindKey}
              autoComplete="off"
              aria-label="Find invoice"
            />
          </div>
          <p className="text-xs text-body">
            {query.trim() ? 'Matching invoices' : "Today's invoices"} · <kbd className="kbd">↑ ↓</kbd> and{' '}
            <kbd className="kbd">Enter</kbd> to choose
          </p>
          <ul className="max-h-[360px] overflow-y-auto rounded-lg border border-stroke dark:border-strokedark">
            {list.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-body">
                {loadingList ? 'Loading…' : 'No invoice found'}
              </li>
            ) : (
              list.map((s, i) => {
                const all = s.items.every((l) => left(l) === 0);
                return (
                  <li
                    key={s.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 border-b border-stroke px-4 py-2.5 last:border-0 dark:border-strokedark ${
                      i === highlight ? 'bg-primary text-white' : ''
                    } ${all ? 'opacity-60' : ''}`}
                    onMouseEnter={() => setHighlight(i)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSale(s);
                    }}
                  >
                    <span className="min-w-0">
                      <span className={`block font-medium ${i === highlight ? '' : 'text-black dark:text-white'}`}>
                        {s.invoiceNo}
                      </span>
                      <span className={`block truncate text-xs ${i === highlight ? 'text-white/80' : 'text-body'}`}>
                        {formatDateTime(s.createdAt)} · {s.items.length} item(s)
                        {s.patient ? ` · ${s.patient.name}` : ''}
                        {s.doctor ? ` · ${s.doctor.name}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm">
                      <span className="block font-semibold">{formatMoney(s.grandTotal)}</span>
                      {(s.returnedTotal ?? 0) > 0 && (
                        <span className={`block text-xs ${i === highlight ? 'text-white/80' : 'text-danger'}`}>
                          {all ? 'Returned in full' : `${formatMoney(s.returnedTotal!)} returned`}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {step === 'items' && sale && (
        <div className="flex flex-col gap-4">
          <div className="text-sm text-body">
            {formatDateTime(sale.createdAt)}
            {sale.patient ? ` · ${sale.patient.name}` : ' · Walk-in'}
            {sale.doctor ? ` · ${sale.doctor.name}` : ''} · Total {formatMoney(sale.grandTotal)}
          </div>
          <div className="overflow-x-auto rounded-lg border border-stroke dark:border-strokedark">
            <table className="table-simple min-w-[560px] table-fixed tabular-nums">
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th className="w-16 text-right">Sold</th>
                  <th className="w-20 text-right">Can return</th>
                  <th className="w-24 text-right">Price</th>
                  <th className="w-24">Return</th>
                  <th className="w-28 text-right">Refund</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((l, i) => {
                  const can = left(l);
                  const err = lineError(i);
                  return (
                    <tr key={l.medicineId} className={can === 0 ? 'opacity-50' : ''}>
                      <td>
                        <span className="block truncate font-medium text-black dark:text-white">
                          {[l.medicineName, l.strength].filter(Boolean).join(' ')}
                        </span>
                        <span className="block truncate text-xs text-body">{l.company}</span>
                      </td>
                      <td className="text-right">{l.quantity}</td>
                      <td className="text-right">{can}</td>
                      <td className="text-right">{formatMoney(l.unitPrice)}</td>
                      <td>
                        <input
                          ref={(el) => (qtyRefs.current[i] = el)}
                          type="number"
                          min={0}
                          max={can}
                          disabled={can === 0}
                          className={`input py-1.5 ${err ? 'input-error' : ''}`}
                          value={qty[i] ?? ''}
                          placeholder="0"
                          title={err || undefined}
                          onChange={(e) => setLine(i, e.target.value)}
                          onKeyDown={onQtyKey(i)}
                          aria-label={`Return quantity of ${l.medicineName}`}
                        />
                      </td>
                      <td className={`text-right font-medium ${err ? 'text-sm text-danger' : 'text-black dark:text-white'}`}>
                        {err || (lineRefund(i) ? formatMoney(lineRefund(i)) : '—')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div>
            <label className="label">Reason (optional)</label>
            <input
              className="input"
              value={reason}
              placeholder="e.g. Not needed, wrong medicine"
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-body">{units} unit(s) back · refund</p>
              <p className="text-title-md font-bold text-black dark:text-white">{formatMoney(refund)}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="btn-outline"
                onClick={() => {
                  setStep('find');
                  setTimeout(() => searchRef.current?.select(), 50);
                }}
              >
                Back <kbd className="kbd ml-1">Esc</kbd>
              </button>
              <button type="button" className="btn-outline" onClick={returnAll}>
                Return all <kbd className="kbd ml-1">A</kbd>
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={saving || units === 0 || hasError}
                onClick={submit}
              >
                <ArrowUturnLeftIcon className="h-4 w-4" />
                {saving ? 'Saving…' : 'Save return'} <kbd className="kbd ml-1">Enter</kbd>
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'done' && done && (
        <div
          className="flex flex-col gap-4"
          onKeyDown={(e) => {
            if (e.key === 'p' || e.key === 'P') {
              e.preventDefault();
              printInvoice();
            }
          }}
        >
          <div className="text-center">
            <p className="text-sm text-body">
              {done.ret.returnNo} · from {done.sale.invoiceNo}
            </p>
            <p className="mt-2 text-sm text-body">Give back to the customer</p>
            <p className="text-title-lg font-bold text-black dark:text-white">{formatMoney(done.ret.refund)}</p>
            <p className="mt-1 text-sm text-body">
              {done.ret.items.reduce((n, x) => n + x.quantity, 0)} unit(s) put back in stock
            </p>
          </div>
          <div className="flex justify-center gap-3">
            <button className="btn-outline" onClick={printInvoice}>
              Print invoice <kbd className="kbd ml-1">P</kbd>
            </button>
            <button autoFocus className="btn-primary" onClick={close}>
              Done <kbd className="kbd ml-1">Enter</kbd>
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ReturnDialog;
