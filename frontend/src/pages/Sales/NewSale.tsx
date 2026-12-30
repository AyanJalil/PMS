import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { ArrowUturnLeftIcon, BanknotesIcon, MagnifyingGlassIcon, TrashIcon } from '@heroicons/react/24/outline';
import InvoiceSheet from '../../components/InvoiceSheet';
import KeyCombobox from '../../components/KeyCombobox';
import Modal from '../../components/Dialog/Modal';
import PatientDialog from '../../components/Dialog/PatientDialog';
import ReturnDialog from './ReturnDialog';
import ShiftDialog from './ShiftDialog';
import StartShift from './StartShift';
import { getDrawer } from '../../services/drawer';
import useStore from '../../store/store';
import { PAYMENT_METHOD, PAYMENT_METHODS, SHIFT, methodOf } from '../../constants';
import useDebounce from '../../hooks/useDebounce';
import { createSale, getNextInvoiceNo } from '../../services/sales';
import { getMedicine, getMedicines } from '../../services/medicines';
import { getPatientHistory, getPatients } from '../../services/patients';
import { getDoctors } from '../../services/users';
import { formatMoney, medicineLabel, newRequestId } from '../../utils/common';
import type { Medicine, Patient, PaymentMethod, Sale, User } from '../../types';

// Point-of-sale screen, built to be used from the keyboard alone.
//
//   F2 medicine search · type, ↑/↓, Enter adds · "3*pana" adds 3
//   empty search: ↑/↓ pick a line, + / − quantity, * edit quantity, Del remove
//   F4 doctor · F8 patient · Enter on empty search or F10: pay
//   payment: pick the method (C cash, K card, E Easypaisa, J JazzCash, B bank), type cash or Txn no., Enter · the bill prints by itself (Auto print)
//   done: Enter new sale, P print again

type Line = { medicine: Medicine; qty: string };

// Remembered on this computer.
const AUTO_PRINT_KEY = 'pos-auto-print';
const readAutoPrint = () => localStorage.getItem(AUTO_PRINT_KEY) !== '0';

const parseQuery = (q: string) => {
  const m = /^\s*(\d+)\s*\*\s*(.*)$/.exec(q);
  return m
    ? { qty: Number(m[1]), text: m[2].trim() }
    : { qty: 1, text: q.trim() };
};

const SHORTCUTS: [string, string][] = [
  // Short labels: they sit as chips in the side panel.
  ['F2', 'Search'],
  ['↑ ↓ Enter', 'Add medicine'],
  ['3*pan', 'Add 3'],
  ['↑ ↓', 'Pick line (empty search)'],
  ['+ −', 'Quantity'],
  ['*', 'Type quantity'],
  ['Del', 'Remove line'],
  ['F4', 'Doctor'],
  ['F8', 'Patient'],
  ['Enter / F10', 'Pay'],
  ['F6', 'Return'],
  ['F9', 'Shift / drawer'],
  ['Esc', 'Clear / back'],
  ['Ctrl+B', 'Sidebar'],
];

const NewSale = () => {
  const [params] = useSearchParams();
  const [cart, setCart] = useState<Line[]>([]);
  const [selected, setSelected] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Medicine[]>([]);
  const [searching, setSearching] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [doctor, setDoctor] = useState<User | null>(null);
  const [doctors, setDoctors] = useState<User[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [newPatientName, setNewPatientName] = useState<string | null>(null);
  const [returnOpen, setReturnOpen] = useState(false);
  // Who is at the counter.
  const me = useStore((s) => s.userDetails);
  // The open shift and its drawer (shared with the header). Sales happen only
  // in an open shift: the pharmacist's own, or any shift for an admin.
  const drawer = useStore((s) => s.shift);
  const setDrawer = useStore((s) => s.setShift);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const loadDrawer = () => getDrawer().then((res) => res.success && setDrawer(res.data));
  const canWork = !!drawer && (me?.role === 'admin' || drawer.openedBy.id === me?.id);
  // The number this sale should get; the real one comes back when it is saved.
  const [nextInvoiceNo, setNextInvoiceNo] = useState('');
  const loadNextInvoiceNo = () =>
    getNextInvoiceNo().then((res) => res.success && setNextInvoiceNo(res.data.invoiceNo));
  const [payOpen, setPayOpen] = useState(false);
  const [cash, setCash] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [payRef, setPayRef] = useState('');
  const cashInputRef = useRef<HTMLInputElement>(null);
  const refInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; cash: number | null } | null>(
    null,
  );
  const [autoPrint, setAutoPrint] = useState(readAutoPrint);
  const printedId = useRef<string | null>(null);
  // One id per sale attempt so a double submit is recorded once.
  const requestId = useRef(newRequestId());

  const searchRef = useRef<HTMLInputElement>(null);
  const doctorRef = useRef<HTMLInputElement>(null);
  const patientRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const { qty: prefixQty, text } = parseQuery(query);
  const debounced = useDebounce(text, 150);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  useEffect(() => {
    getDoctors().then((res) => res.success && setDoctors(res.data));
    loadNextInvoiceNo();
    loadDrawer();
    focusSearch();
  }, []);

  useEffect(() => {
    const pid = params.get('patient');
    if (pid)
      getPatientHistory(pid).then(
        (res) => res.success && setPatient(res.data.patient),
      );
  }, [params]);

  useEffect(() => {
    if (!debounced) {
      setResults([]);
      return;
    }
    let alive = true;
    setSearching(true);
    getMedicines({ search: debounced }).then((res) => {
      if (!alive) return;
      setSearching(false);
      const list = res.success ? res.data.slice(0, 8) : [];
      setResults(list);
      const first = list.findIndex((m) => m.availableQty > 0);
      setHighlight(first < 0 ? 0 : first);
    });
    return () => {
      alive = false;
    };
  }, [debounced]);

  // ---- cart ---------------------------------------------------------------

  const qtyOf = (l: Line) => Number(l.qty);
  const lineError = (l: Line) => {
    const q = qtyOf(l);
    if (!Number.isInteger(q) || q <= 0) return 'Whole number';
    if (q > l.medicine.availableQty) return `Only ${l.medicine.availableQty}`;
    return '';
  };
  const total = cart.reduce(
    (s, l) => s + (lineError(l) ? 0 : qtyOf(l) * l.medicine.salePrice),
    0,
  );
  const units = cart.reduce((s, l) => s + (qtyOf(l) || 0), 0);

  const addMedicine = (m: Medicine, qty: number) => {
    if (m.availableQty === 0) {
      toast.error(`${m.name} is out of stock`);
      return;
    }
    const idx = cart.findIndex((l) => l.medicine.id === m.id);
    if (idx >= 0) {
      setCart((c) =>
        c.map((l, i) =>
          i === idx ? { ...l, qty: String((qtyOf(l) || 0) + qty) } : l,
        ),
      );
      setSelected(idx);
    } else {
      setCart((c) => [...c, { medicine: m, qty: String(qty) }]);
      setSelected(cart.length);
    }
    setQuery('');
    setResults([]);
  };

  const setQty = (idx: number, qty: string) =>
    setCart((c) => c.map((l, i) => (i === idx ? { ...l, qty } : l)));

  const bump = (idx: number, by: number) => {
    const l = cart[idx];
    if (!l) return;
    const max = l.medicine.availableQty;
    const next = Math.max(1, (qtyOf(l) || 0) + by);
    if (by > 0 && next > max) {
      toast.info(`Only ${max} of ${l.medicine.name} in stock`, { toastId: 'stock-max' });
      setQty(idx, String(max));
      return;
    }
    setQty(idx, String(next));
  };

  const removeLine = (idx: number) => {
    setCart((c) => c.filter((_, i) => i !== idx));
    setSelected((s) => Math.max(0, Math.min(s, cart.length - 2)));
  };

  // After a stock conflict, show the latest quantities.
  const refreshStock = async () => {
    const fresh = await Promise.all(
      cart.map((l) => getMedicine(l.medicine.id)),
    );
    setCart((c) =>
      c.map((l, i) =>
        fresh[i]?.success ? { ...l, medicine: fresh[i].data } : l,
      ),
    );
  };

  // ---- pay ------------------------------------------------------------------

  const openPay = () => {
    if (cart.length === 0) {
      toast.info('Add a medicine first');
      focusSearch();
      return;
    }
    const bad = cart.findIndex((l) => lineError(l));
    if (bad >= 0) {
      toast.error(`Check the quantity of ${cart[bad].medicine.name}`);
      setSelected(bad);
      setTimeout(() => qtyRefs.current[bad]?.select(), 0);
      return;
    }
    setCash('');
    setMethod('cash');
    setPayRef('');
    // Another counter may have used the number meanwhile.
    loadNextInvoiceNo();
    setPayOpen(true);
  };

  const cashNum = cash.trim() === '' ? null : Number(cash);
  const isCash = method === 'cash';
  const cashBad =
    isCash && cashNum !== null && (!Number.isFinite(cashNum) || cashNum < total);
  const pickMethod = (m: PaymentMethod) => {
    setMethod(m);
    setTimeout(() => (m === 'cash' ? cashInputRef : refInputRef).current?.focus(), 0);
  };

  const submit = async () => {
    if (submitting || cashBad) return;
    setSubmitting(true);
    const res = await createSale({
      patientId: patient?.id ?? null,
      doctorId: doctor?.id ?? null,
      items: cart.map((l) => ({
        medicineId: l.medicine.id,
        quantity: qtyOf(l),
      })),
      paymentMethod: method,
      cashReceived: isCash ? cashNum : null,
      paymentRef: isCash ? undefined : payRef,
      clientRequestId: requestId.current,
    });
    setSubmitting(false);
    setPayOpen(false);
    if (!res.success) {
      toast.error(res.message);
      refreshStock();
      focusSearch();
      return;
    }
    requestId.current = newRequestId();
    setDone({ sale: res.data, cash: isCash ? cashNum : null });
    loadDrawer();
  };

  const newSale = () => {
    loadNextInvoiceNo();
    setDone(null);
    setCart([]);
    setSelected(0);
    setQuery('');
    setResults([]);
    setDoctor(null);
    setPatient(null);
    setCash('');
    focusSearch();
  };

  // The bill is rendered below (print-only), so printing needs no new tab.
  const printBill = () => window.print();

  // Print each completed sale once, as soon as its bill is on the page.
  useEffect(() => {
    if (!done || !autoPrint || printedId.current === done.sale.id) return;
    printedId.current = done.sale.id;
    const t = setTimeout(printBill, 150);
    return () => clearTimeout(t);
  }, [done, autoPrint]);

  const toggleAutoPrint = (on: boolean) => {
    setAutoPrint(on);
    localStorage.setItem(AUTO_PRINT_KEY, on ? '1' : '0');
  };

  // ---- keyboard -----------------------------------------------------------

  // Screen-wide keys; dialogs handle their own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (payOpen || done || newPatientName !== null || returnOpen || drawerOpen) return;
      if (!canWork) return; // the start-shift panel handles its own keys
      if (e.key === 'F9') {
        e.preventDefault();
        setDrawerOpen(true);
      } else if (e.key === 'F6') {
        e.preventDefault();
        setReturnOpen(true);
      } else if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        doctorRef.current?.focus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        patientRef.current?.focus();
      } else if (e.key === 'F10' || (e.key === 'Enter' && e.ctrlKey)) {
        e.preventDefault();
        openPay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hasText = text.length > 0;
    const pick = (dir: 1 | -1) => {
      if (results.length === 0) return;
      let i = highlight;
      for (let n = 0; n < results.length; n++) {
        i = (i + dir + results.length) % results.length;
        if (results[i].availableQty > 0) break;
      }
      setHighlight(i);
    };

    if (hasText) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        pick(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        pick(-1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const m = results[highlight];
        if (m) addMedicine(m, prefixQty);
        else if (!searching) toast.info(`No medicine matches “${text}”`);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setQuery('');
      }
      return;
    }

    // Empty search box: keys act on the selected cart line.
    if (query.trim() !== '') return; // e.g. "3*" typed, waiting for a name
    if (e.key === 'Enter') {
      e.preventDefault();
      openPay();
    } else if (e.key === 'ArrowDown' && cart.length) {
      e.preventDefault();
      setSelected((s) => Math.min(cart.length - 1, s + 1));
    } else if (e.key === 'ArrowUp' && cart.length) {
      e.preventDefault();
      setSelected((s) => Math.max(0, s - 1));
    } else if ((e.key === '+' || e.key === '=') && cart.length) {
      e.preventDefault();
      bump(selected, 1);
    } else if (e.key === '-' && cart.length) {
      e.preventDefault();
      bump(selected, -1);
    } else if (e.key === '*' && cart.length) {
      e.preventDefault();
      qtyRefs.current[selected]?.select();
    } else if (e.key === 'Delete' && cart.length) {
      e.preventDefault();
      removeLine(selected);
    }
  };

  const onQtyKey =
    (idx: number) => (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        focusSearch();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next =
          e.key === 'ArrowDown'
            ? Math.min(cart.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        setSelected(next);
        qtyRefs.current[next]?.select();
      }
    };

  // The cart scrolls inside its panel: keep the selected line in view.
  useEffect(() => {
    rowRefs.current[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, cart.length]);

  // ---- view -----------------------------------------------------------------

  const change = isCash && cashNum !== null && !cashBad ? cashNum - total : null;

  return (
    <>
      {done && (
        <div className="print-only">
          <InvoiceSheet sale={done.sale} />
        </div>
      )}
      {/* Large screens: fills the screen like a till; only the cart and the
          side panel scroll inside. */}
      <div className="no-print flex flex-col xl:h-full">
        <div className="mb-3 flex shrink-0 flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-black dark:text-white">
              New Sale
            </h2>
            <p className="text-sm text-body">
              Keyboard point of sale — shortcuts on the right
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-lg border border-stroke bg-white px-4 py-2 text-sm dark:border-strokedark dark:bg-boxdark">
              <span className="text-body">At the counter: </span>
              <span className="font-semibold text-black dark:text-white">
                {me?.name}
              </span>
              {drawer && (
                <span className={`badge ml-2 ${SHIFT[drawer.shift].className}`}>
                  {SHIFT[drawer.shift].label}
                  {drawer.openedBy.id !== me?.id ? ` · ${drawer.openedBy.name}` : ''}
                </span>
              )}
            </div>
            {canWork && (
              <>
                <button
                  className="btn-outline"
                  tabIndex={-1}
                  onClick={() => setDrawerOpen(true)}
                  title="Drawer balance, cash in / out and closing the shift"
                >
                  <BanknotesIcon className="h-4 w-4" />
                  Drawer {formatMoney(drawer!.summary.expectedCash)} · Close shift
                  <kbd className="kbd ml-1">F9</kbd>
                </button>
                <button
                  className="btn-outline"
                  tabIndex={-1}
                  onClick={() => setReturnOpen(true)}
                >
                  <ArrowUturnLeftIcon className="h-4 w-4" /> Return{' '}
                  <kbd className="kbd ml-1">F6</kbd>
                </button>
              </>
            )}
          </div>
        </div>

        {drawer === undefined ? null : !canWork ? (
          <StartShift
            open={drawer}
            onStarted={(sh) => {
              setDrawer(sh);
              loadNextInvoiceNo();
              focusSearch();
            }}
          />
        ) : (
        <div className="grid grid-cols-1 gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-3 xl:grid-rows-[minmax(0,1fr)]">
          <div className="flex flex-col gap-4 xl:col-span-2 xl:min-h-0">
            {/* Medicine search */}
            <div className="card relative shrink-0 p-4">
              <label className="label flex items-center justify-between">
                <span>Medicine</span>
                <kbd className="kbd">F2</kbd>
              </label>
              <div className="relative">
                <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-bodydark2" />
                <input
                  ref={searchRef}
                  className="input py-3 pl-10 text-lg"
                  placeholder="Type medicine name, company or formula…  (3*pan adds 3)"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onSearchKey}
                  autoComplete="off"
                  aria-label="Medicine search"
                />
              </div>
              {prefixQty > 1 && (
                <p className="mt-1 text-xs font-medium text-primary">
                  Adding {prefixQty} units
                </p>
              )}
              {text && (
                <ul className="absolute left-4 right-4 z-99 mt-1 max-h-[55vh] overflow-y-auto rounded-lg border border-stroke bg-white shadow-default dark:border-strokedark dark:bg-boxdark">
                  {searching && results.length === 0 ? (
                    <li className="px-4 py-3 text-sm text-body">Searching…</li>
                  ) : results.length === 0 ? (
                    <li className="px-4 py-3 text-sm text-body">
                      No medicine matches “{text}”.
                    </li>
                  ) : (
                    results.map((m, i) => {
                      const out = m.availableQty === 0;
                      const inCart = cart.find((l) => l.medicine.id === m.id);
                      return (
                        <li
                          key={m.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 border-b border-stroke px-4 py-2.5 last:border-0 dark:border-strokedark ${
                            i === highlight && !out
                              ? 'bg-primary text-white'
                              : ''
                          } ${out ? 'cursor-not-allowed opacity-50' : ''}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            if (!out) addMedicine(m, prefixQty);
                          }}
                          onMouseEnter={() => !out && setHighlight(i)}
                        >
                          <span className="min-w-0">
                            <span
                              className={`block truncate font-medium ${i === highlight && !out ? '' : 'text-black dark:text-white'}`}
                            >
                              {medicineLabel(m)}
                            </span>
                            <span
                              className={`block truncate text-xs ${i === highlight && !out ? 'text-white/80' : 'text-body'}`}
                            >
                              {m.formula} · {m.company}
                            </span>
                          </span>
                          <span className="shrink-0 text-right text-sm">
                            <span className="block font-semibold">
                              {formatMoney(m.salePrice)}
                            </span>
                            <span
                              className={`block text-xs ${i === highlight && !out ? 'text-white/80' : 'text-body'}`}
                            >
                              {out
                                ? 'Out of stock'
                                : `${m.availableQty} in stock`}
                              {inCart ? ` · ${inCart.qty} in sale` : ''}
                            </span>
                          </span>
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </div>

            {/* Cart */}
            <div className="card flex flex-col xl:min-h-0 xl:flex-1">
              <div className="flex shrink-0 items-center justify-between border-b border-stroke px-4 py-2.5 text-sm dark:border-strokedark">
                <span>
                  <span className="text-body">Invoice </span>
                  <span className="font-semibold text-black dark:text-white">
                    {nextInvoiceNo || '…'}
                  </span>
                </span>
                <span className="text-body">
                  {cart.length} item(s) · {units} unit(s)
                </span>
              </div>
              {cart.length === 0 ? (
                <div className="px-5 py-14 text-center text-sm text-body">
                  Type a medicine name and press{' '}
                  <kbd className="kbd">Enter</kbd> to add it.
                </div>
              ) : (
                <div className="overflow-auto xl:min-h-0 xl:flex-1">
                  {/* Fixed widths: changing a quantity must not move the row */}
                  <table className="table-simple min-w-[640px] table-fixed tabular-nums">
                    <thead className="sticky top-0 z-1">
                      <tr>
                        <th className="w-10 !px-3">#</th>
                        <th>Medicine</th>
                        <th className="w-20 !px-3 text-right">Stock</th>
                        <th className="w-24 !px-3 text-right">Price</th>
                        <th className="w-24 !px-3">Qty</th>
                        <th className="w-28 !px-3 text-right">Total</th>
                        <th className="w-10 !px-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {cart.map((l, i) => {
                        const err = lineError(l);
                        return (
                          <tr
                            key={l.medicine.id}
                            ref={(el) => (rowRefs.current[i] = el)}
                            className={
                              i === selected
                                ? 'bg-primary-light/50 dark:bg-meta-4'
                                : ''
                            }
                            onClick={() => setSelected(i)}
                          >
                            <td
                              className={
                                i === selected
                                  ? 'font-bold text-primary'
                                  : 'text-body'
                              }
                            >
                              {i + 1}
                            </td>
                            <td>
                              <span className="block truncate font-medium text-black dark:text-white">
                                {medicineLabel(l.medicine)}
                              </span>
                              <span className="block truncate text-xs text-body">
                                {l.medicine.formula} · {l.medicine.company}
                              </span>
                            </td>
                            <td className="text-right">
                              {l.medicine.availableQty}
                            </td>
                            <td className="whitespace-nowrap !px-3 text-right">
                              {formatMoney(l.medicine.salePrice)}
                            </td>
                            <td>
                              <input
                                ref={(el) => (qtyRefs.current[i] = el)}
                                type="number"
                                min={1}
                                max={l.medicine.availableQty}
                                className={`input py-1.5 ${err ? 'input-error' : ''}`}
                                value={l.qty}
                                title={err || undefined}
                                onFocus={() => setSelected(i)}
                                onChange={(e) => setQty(i, e.target.value)}
                                onKeyDown={onQtyKey(i)}
                                aria-label={`Quantity of ${l.medicine.name}`}
                              />
                            </td>
                            {/* The error sits in the Total cell, so the row keeps its height */}
                            <td
                              className={`whitespace-nowrap !px-3 text-right font-medium ${err ? 'text-sm text-danger' : 'text-black dark:text-white'}`}
                            >
                              {err ||
                                formatMoney(qtyOf(l) * l.medicine.salePrice)}
                            </td>
                            <td className="text-right">
                              <button
                                tabIndex={-1}
                                className="text-danger"
                                aria-label={`Remove ${l.medicine.name}`}
                                onClick={() => removeLine(i)}
                              >
                                <TrashIcon className="h-5 w-5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Side panel */}
          <div className="flex flex-col gap-3 xl:min-h-0 xl:overflow-y-auto">
            <div className="card flex flex-col gap-3 p-3.5">
              <KeyCombobox<User>
                label="Doctor (prescription)"
                shortcut="F4"
                value={doctor}
                onChange={setDoctor}
                inputRef={doctorRef}
                onDone={focusSearch}
                load={async (q) => {
                  const s = q.toLowerCase();
                  return doctors.filter(
                    (d) => !s || d.name.toLowerCase().includes(s),
                  );
                }}
                getKey={(d) => d.id}
                renderOption={(d) => d.name}
                renderValue={(d) => (
                  <span className="font-medium text-black dark:text-white">
                    {d.name}
                  </span>
                )}
                noneLabel="No doctor"
                placeholder="No doctor — type a name"
              />
              <KeyCombobox<Patient>
                label="Patient (optional)"
                shortcut="F8"
                value={patient}
                onChange={setPatient}
                inputRef={patientRef}
                onDone={focusSearch}
                load={async (q) => {
                  const res = await getPatients(q);
                  return res.success ? res.data : [];
                }}
                getKey={(p) => p.id}
                renderOption={(p) => (
                  <span className="flex justify-between gap-2">
                    <span>{p.name}</span>
                    <span className="opacity-75">{p.phone}</span>
                  </span>
                )}
                renderValue={(p) => (
                  <span>
                    <span className="font-medium text-black dark:text-white">
                      {p.name}
                    </span>{' '}
                    <span className="text-body">{p.phone}</span>
                  </span>
                )}
                noneLabel="Walk-in customer"
                placeholder="Walk-in — type name or phone"
                onCreate={(q) => setNewPatientName(/\d/.test(q) ? '' : q)}
                createLabel={(q) => `New patient “${q}”`}
              />
            </div>

            {/* Item and unit counts are shown above the cart. */}
            <div className="card p-3.5">
              <div className="flex items-baseline justify-between">
                <span className="text-body">Total</span>
                <span className="text-title-lg font-bold text-black dark:text-white">
                  {formatMoney(total)}
                </span>
              </div>
              <button
                className="btn-primary mt-3 w-full py-3 text-base"
                onClick={openPay}
                disabled={cart.length === 0}
              >
                Pay <kbd className="kbd ml-2">F10</kbd>
              </button>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-sm text-body">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  className="h-4 w-4 accent-primary"
                  checked={autoPrint}
                  onChange={(e) => toggleAutoPrint(e.target.checked)}
                />
                Print the bill after each sale
              </label>
            </div>

            <div className="card p-3.5">
              <h3 className="mb-2 text-sm font-semibold text-black dark:text-white">
                Keyboard
              </h3>
              <dl className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs">
                {SHORTCUTS.map(([k, v]) => (
                  <div key={k + v} className="flex items-center gap-1.5">
                    <dt>
                      <kbd className="kbd">{k}</kbd>
                    </dt>
                    <dd className="text-body">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Payment */}
      <Modal
        isOpen={payOpen}
        close={() => {
          setPayOpen(false);
          focusSearch();
        }}
        title="Payment"
        size="sm"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => {
            // C / K / E / J / B pick the method. In the reference box a plain
            // letter switches only while the box is empty; once something is
            // typed, letters go into the box and Alt+letter still switches.
            if (e.ctrlKey || e.metaKey) return;
            if (e.target === refInputRef.current && !e.altKey && payRef !== '') return;
            const m = PAYMENT_METHODS.find((x) => PAYMENT_METHOD[x].key === e.key.toUpperCase());
            if (m) {
              e.preventDefault();
              pickMethod(m);
            }
          }}
        >
          <div className="flex items-baseline justify-between">
            <span className="text-body">Total</span>
            <span className="text-title-lg font-bold text-black dark:text-white">
              {formatMoney(total)}
            </span>
          </div>
          <div className="text-sm text-body">
            {cart.length} item(s){doctor ? ` · ${doctor.name}` : ''}
            {patient ? ` · ${patient.name}` : ''}
          </div>
          <div>
            <label className="label">Payment method</label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  tabIndex={-1}
                  aria-pressed={method === m}
                  onClick={() => pickMethod(m)}
                  className={`flex flex-col items-center gap-1 rounded-lg border-2 px-1 py-2 text-xs font-semibold ${
                    method === m
                      ? 'border-primary bg-primary-light/50 text-primary-dark'
                      : 'border-stroke text-body hover:border-primary/50 dark:border-strokedark'
                  }`}
                >
                  {PAYMENT_METHOD[m].label}
                  <kbd className="kbd">{PAYMENT_METHOD[m].key}</kbd>
                </button>
              ))}
            </div>
          </div>
          {/* One fixed-size block for every method: the label, the input and
              the hint line keep their height, so switching to or from cash
              does not move the field or resize the (centered) dialog. */}
          <div>
            <label className="label truncate">
              {isCash
                ? 'Cash received (optional)'
                : `${PAYMENT_METHOD[method].label} transaction / reference no. (optional)`}
            </label>
            {isCash ? (
              <input
                key="cash"
                ref={cashInputRef}
                autoFocus
                type="number"
                min={0}
                step="any"
                className={`input h-14 py-3 text-lg ${cashBad ? 'input-error' : ''}`}
                value={cash}
                placeholder={String(total)}
                onChange={(e) => setCash(e.target.value)}
              />
            ) : (
              <input
                key="ref"
                ref={refInputRef}
                autoFocus
                className="input h-14 py-3 text-lg"
                maxLength={60}
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="e.g. TID or last 4 digits"
              />
            )}
            <div className="mt-1 flex h-7 items-center overflow-hidden whitespace-nowrap">
              {!isCash ? (
                <p className="text-xs text-body">
                  Not counted in the cash drawer · C for cash (Alt+C once typed)
                </p>
              ) : cashBad ? (
                <p className="text-sm font-medium text-danger">Less than the total</p>
              ) : change !== null ? (
                <p className="text-lg font-semibold text-success">
                  Change: {formatMoney(change)}
                </p>
              ) : (
                <p className="text-xs text-body">Leave empty for exact amount</p>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              className="btn-outline"
              onClick={() => {
                setPayOpen(false);
                focusSearch();
              }}
            >
              Back <kbd className="kbd ml-1">Esc</kbd>
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={submitting || cashBad}
            >
              {submitting ? 'Saving…' : 'Complete sale'}{' '}
              <kbd className="kbd ml-1">Enter</kbd>
            </button>
          </div>
        </form>
      </Modal>

      {/* Done */}
      <Modal isOpen={!!done} close={newSale} title="Sale completed" size="sm">
        {done && (
          <div
            className="flex flex-col gap-4"
            onKeyDown={(e) => {
              if (e.key === 'p' || e.key === 'P') {
                e.preventDefault();
                printBill();
              } else if (e.key === 'n' || e.key === 'N') {
                e.preventDefault();
                newSale();
              }
            }}
          >
            <div className="text-center">
              <p className="text-sm text-body">Invoice</p>
              <p className="text-xl font-bold text-black dark:text-white">
                {done.sale.invoiceNo}
              </p>
              <p className="mt-2 text-title-md font-bold text-black dark:text-white">
                {formatMoney(done.sale.grandTotal)}
              </p>
              <p className="mt-1 text-sm text-body">
                Paid by {PAYMENT_METHOD[methodOf(done.sale.payment)].label}
                {done.sale.payment?.reference ? ` · ${done.sale.payment.reference}` : ''}
              </p>
              {done.cash !== null && (
                <p className="mt-1 text-lg font-semibold text-success">
                  Change {formatMoney(done.cash - done.sale.grandTotal)}
                </p>
              )}
              {done.sale.doctor && (
                <p className="mt-1 text-sm text-body">
                  Recorded for {done.sale.doctor.name}
                </p>
              )}
              {autoPrint && (
                <p className="mt-1 text-xs text-body">
                  Bill sent to the printer
                </p>
              )}
            </div>
            <div className="flex justify-center gap-3">
              <button className="btn-outline" onClick={printBill}>
                {autoPrint ? 'Print again' : 'Print'}{' '}
                <kbd className="kbd ml-1">P</kbd>
              </button>
              <button autoFocus className="btn-primary" onClick={newSale}>
                New sale <kbd className="kbd ml-1">Enter</kbd>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ReturnDialog
        isOpen={returnOpen}
        close={() => {
          setReturnOpen(false);
          loadDrawer();
          focusSearch();
        }}
      />

      <ShiftDialog
        isOpen={drawerOpen}
        close={() => {
          setDrawerOpen(false);
          focusSearch();
        }}
        onChanged={setDrawer}
      />

      <PatientDialog
        isOpen={newPatientName !== null}
        initialName={newPatientName ?? ''}
        close={() => {
          setNewPatientName(null);
          focusSearch();
        }}
        onSaved={(p) => {
          setNewPatientName(null);
          setPatient(p);
          focusSearch();
        }}
      />
    </>
  );
};

export default NewSale;
