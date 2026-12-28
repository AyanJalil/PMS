import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { MagnifyingGlassIcon, TrashIcon } from '@heroicons/react/24/outline';
import InvoiceSheet from '../../components/InvoiceSheet';
import KeyCombobox from '../../components/KeyCombobox';
import Modal from '../../components/Dialog/Modal';
import PatientDialog from '../../components/Dialog/PatientDialog';
import useDebounce from '../../hooks/useDebounce';
import { createSale } from '../../services/sales';
import { getMedicine, getMedicines } from '../../services/medicines';
import { getPatientHistory, getPatients } from '../../services/patients';
import { getDoctors } from '../../services/users';
import { formatMoney, medicineLabel, newRequestId } from '../../utils/common';
import type { Medicine, Patient, Sale, User } from '../../types';

// Point-of-sale screen, built to be used from the keyboard alone.
//
//   F2 medicine search · type, ↑/↓, Enter adds · "3*pana" adds 3
//   empty search: ↑/↓ pick a line, + / − quantity, * edit quantity, Del remove
//   F4 doctor · F8 patient · Enter on empty search or F10: pay
//   payment: type cash, Enter · the bill prints by itself (Auto print)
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
  ['F2', 'Medicine search'],
  ['↑ ↓  Enter', 'Pick and add a medicine'],
  ['3*pan', 'Add 3 at once'],
  ['↑ ↓', 'Pick a line (empty search)'],
  ['+  −', 'Change its quantity'],
  ['*', 'Type its quantity'],
  ['Del', 'Remove the line'],
  ['F4', 'Doctor'],
  ['F8', 'Patient'],
  ['Enter / F10', 'Pay (empty search)'],
  ['Esc', 'Clear search / back'],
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
  const [payOpen, setPayOpen] = useState(false);
  const [cash, setCash] = useState('');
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

  const { qty: prefixQty, text } = parseQuery(query);
  const debounced = useDebounce(text, 150);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  useEffect(() => {
    getDoctors().then((res) => res.success && setDoctors(res.data));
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
    setQty(idx, String(Math.max(1, (qtyOf(l) || 0) + by)));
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
    setPayOpen(true);
  };

  const cashNum = cash.trim() === '' ? null : Number(cash);
  const cashBad =
    cashNum !== null && (!Number.isFinite(cashNum) || cashNum < total);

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
    setDone({ sale: res.data, cash: cashNum });
  };

  const newSale = () => {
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
      if (payOpen || done || newPatientName !== null) return;
      if (e.key === 'F2') {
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

  // ---- view -----------------------------------------------------------------

  const change = cashNum !== null && !cashBad ? cashNum - total : null;

  return (
    <>
      {done && (
        <div className="print-only">
          <InvoiceSheet sale={done.sale} />
        </div>
      )}
      <div className="no-print">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-title-md2 font-semibold text-black dark:text-white">
              New Sale
            </h2>
            <p className="text-sm text-body">
              Keyboard point of sale — shortcuts on the right
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
          <div className="flex flex-col gap-5 xl:col-span-2">
            {/* Medicine search */}
            <div className="card relative p-4">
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
                <ul className="absolute left-4 right-4 z-99 mt-1 max-h-[420px] overflow-y-auto rounded-lg border border-stroke bg-white shadow-default dark:border-strokedark dark:bg-boxdark">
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
            <div className="card">
              {cart.length === 0 ? (
                <div className="px-5 py-14 text-center text-sm text-body">
                  Type a medicine name and press{' '}
                  <kbd className="kbd">Enter</kbd> to add it.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="table-simple">
                    <thead>
                      <tr>
                        <th className="w-10">#</th>
                        <th>Medicine</th>
                        <th className="text-right">In stock</th>
                        <th className="text-right">Price</th>
                        <th className="w-28">Qty</th>
                        <th className="text-right">Total</th>
                        <th className="w-10"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {cart.map((l, i) => {
                        const err = lineError(l);
                        return (
                          <tr
                            key={l.medicine.id}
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
                              <span className="font-medium text-black dark:text-white">
                                {medicineLabel(l.medicine)}
                              </span>
                              <span className="block text-xs text-body">
                                {l.medicine.formula} · {l.medicine.company}
                              </span>
                            </td>
                            <td className="text-right">
                              {l.medicine.availableQty}
                            </td>
                            <td className="text-right">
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
                                onFocus={() => setSelected(i)}
                                onChange={(e) => setQty(i, e.target.value)}
                                onKeyDown={onQtyKey(i)}
                                aria-label={`Quantity of ${l.medicine.name}`}
                              />
                              {err && <p className="field-error">{err}</p>}
                            </td>
                            <td className="text-right font-medium text-black dark:text-white">
                              {err
                                ? '—'
                                : formatMoney(qtyOf(l) * l.medicine.salePrice)}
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
          <div className="flex flex-col gap-5">
            <div className="card flex flex-col gap-4 p-4">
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

            <div className="card p-4">
              <div className="flex justify-between text-sm text-body">
                <span>
                  {cart.length} item(s) · {units} unit(s)
                </span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-body">Total</span>
                <span className="text-title-lg font-bold text-black dark:text-white">
                  {formatMoney(total)}
                </span>
              </div>
              <button
                className="btn-primary mt-4 w-full py-3 text-base"
                onClick={openPay}
                disabled={cart.length === 0}
              >
                Pay <kbd className="kbd ml-2">F10</kbd>
              </button>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-body">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  className="h-4 w-4 accent-primary"
                  checked={autoPrint}
                  onChange={(e) => toggleAutoPrint(e.target.checked)}
                />
                Print the bill automatically after each sale
              </label>
            </div>

            <div className="card p-4">
              <h3 className="mb-3 text-sm font-semibold text-black dark:text-white">
                Keyboard
              </h3>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
                {SHORTCUTS.map(([k, v]) => (
                  <div key={k + v} className="contents">
                    <dt>
                      <kbd className="kbd">{k}</kbd>
                    </dt>
                    <dd className="self-center text-body">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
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
            <label className="label">Cash received (optional)</label>
            <input
              autoFocus
              type="number"
              min={0}
              step="any"
              className={`input py-3 text-lg ${cashBad ? 'input-error' : ''}`}
              value={cash}
              placeholder={String(total)}
              onChange={(e) => setCash(e.target.value)}
            />
            {cashBad ? (
              <p className="field-error">Less than the total</p>
            ) : change !== null ? (
              <p className="mt-2 text-lg font-semibold text-success">
                Change: {formatMoney(change)}
              </p>
            ) : (
              <p className="mt-1 text-xs text-body">
                Leave empty for exact amount
              </p>
            )}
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
