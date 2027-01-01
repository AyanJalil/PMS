import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { ArrowUturnLeftIcon, BanknotesIcon, InboxStackIcon, MagnifyingGlassIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import InvoiceSheet from '../../components/InvoiceSheet';
import KeyCombobox from '../../components/KeyCombobox';
import Modal from '../../components/Dialog/Modal';
import PatientDialog from '../../components/Dialog/PatientDialog';
import PendingBills from './PendingBills';
import ReturnDialog from './ReturnDialog';
import ShiftDialog from './ShiftDialog';
import StartShift from './StartShift';
import { getDrawer } from '../../services/drawer';
import useStore from '../../store/store';
import usePosQueue, { MAX_SLOTS, emptySlot, isEmptySlot, type Line, type Slot } from '../../store/posQueue';
import { COUNTER, PAYMENT_METHOD, PAYMENT_METHODS, SHIFT, counterOf } from '../../constants';
import { cancelBill, createBill, getBills } from '../../services/bills';
import useDebounce from '../../hooks/useDebounce';
import { createSale, getNextInvoiceNo } from '../../services/sales';
import { getMedicine, getMedicines } from '../../services/medicines';
import { getPatientHistory, getPatients } from '../../services/patients';
import { getDoctors } from '../../services/users';
import { formatMoney, hasBox, medicineLabel, newRequestId, packText } from '../../utils/common';

const round2 = (n: number) => Math.round(n * 100) / 100;
import type { Bill, Medicine, Patient, PaymentMethod, Sale, User } from '../../types';

// Point-of-sale screen, built to be used from the keyboard alone.
//
//   F2 medicine search · type, ↑/↓, Enter adds the medicine with box and unit at 0,
//   the cursor in Box (Unit when it has no box): type the count, → / ← switch,
//   Enter back to the search · "3*pana" adds 3 · "2b*pana" adds 2 boxes
//   empty search: ↑/↓ pick a line, + / − quantity, * edit quantity, / edit boxes, Del remove
//   F4 doctor · F8 patient · Enter on empty search or F10: pay
//   payment: pick the method (C cash, K card, E Easypaisa, J JazzCash, B bank), type cash or Txn no., Enter · the bill prints by itself (Auto print)
//   done: the sale is saved, its bill prints (Auto print) and the screen is ready for the next one
//
// Counters: at a bill counter the same screen makes a bill and F10 sends it to
// the cash counter (no payment, no stock taken). The cash counter gets them as
// pending bills: F3 lists them, Enter opens one in the sale, then pay as usual.
// The bill counter prints the bill; paying it at the cash counter prints nothing.
//
// Bills on hold (both counters): Alt+N holds the sale on screen and starts
// a new one, Alt+1…9 switch between them, Alt+W twice closes the one on screen.
// They live in memory (store/posQueue.ts): a refresh or logout clears them.


// Remembered on this computer.
const AUTO_PRINT_KEY = 'pos-auto-print';
const readAutoPrint = () => localStorage.getItem(AUTO_PRINT_KEY) !== '0';

// "3*pan": 3 units; "2b*pan": 2 boxes. Without a count (given: false) the
// medicine is added at 0 for the pharmacist to type the count.
const parseQuery = (q: string) => {
  const m = /^\s*(\d+)\s*(b?)\s*\*\s*(.*)$/i.exec(q);
  return m
    ? { qty: Number(m[1]), box: m[2] !== '', text: m[3].trim(), given: true }
    : { qty: 1, box: false, text: q.trim(), given: false };
};

const SHORTCUTS_ALL: [string, string][] = [
  // Short labels: they sit as chips in the side panel.
  ['F2', 'Search'],
  ['↑ ↓ Enter', 'Add, then type count'],
  ['3*pan', 'Add 3'],
  ['2b*pan', 'Add 2 boxes'],
  ['↑ ↓', 'Pick line'],
  ['+ −', 'Quantity'],
  ['*', 'Type quantity'],
  ['/', 'Type boxes'],
  ['← →', 'Box ↔ unit'],
  ['Del', 'Clear / remove'],
  ['F4', 'Doctor'],
  ['F8', 'Patient'],
  ['F7', 'Discount'],
  ['Enter / F10', 'Pay'],
  ['F3', 'Pending bills'],
  ['Alt+N · 1…9', 'Hold / switch'],
  ['Alt+W', 'Close bill'],
  ['F6', 'Return'],
  ['F9', 'Shift / drawer'],
  ['Esc', 'Clear / back'],
];

// The bill counter sends bills: no payment, pending bills or returns.
const shortcutsFor = (billMode: boolean): [string, string][] =>
  billMode
    ? SHORTCUTS_ALL.filter(([k]) => !['F3', 'F6'].includes(k)).map(([k, v]) =>
        k === 'Enter / F10' ? [k, 'Send bill'] : k === 'F9' ? [k, 'Shift'] : [k, v],
      )
    : SHORTCUTS_ALL;

// What a held bill comes to, for its tab.
const slotTotal = (s: Slot) => {
  const sub = s.cart.reduce(
    (n, l) =>
      n +
      (Number(l.qty) || 0) * l.medicine.salePrice +
      (hasBox(l.medicine) ? (Number(l.boxes) || 0) * (l.medicine.boxPrice ?? 0) : 0),
    0,
  );
  const pct = Number(s.discText) || 0;
  return round2(sub - (sub * pct) / 100);
};
const slotLabel = (s: Slot) =>
  s.patient?.name ?? s.bill?.billNo ?? (s.cart.length ? `${s.cart.length} item(s)` : 'New');

// A bill from the bill counter in the shape the printed bill reads.
const billAsSale = (b: Bill): Sale =>
  ({
    id: b.id,
    invoiceNo: b.billNo,
    createdAt: b.createdAt,
    patient: b.patient,
    doctor: b.doctor,
    soldBy: b.createdBy,
    type: 'counter',
    items: b.items.map((l) => ({
      medicineId: l.medicineId,
      medicineName: l.medicineName,
      company: l.company,
      formula: l.formula,
      strength: l.strength,
      dosageForm: l.dosageForm,
      quantity: l.quantity + (l.boxes || 0) * (l.packSize ?? 0),
      ...(l.boxes ? { boxes: l.boxes, packSize: l.packSize, boxPrice: l.boxPrice } : {}),
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      grossTotal: l.lineTotal,
      batches: [],
    })),
    grandTotal: b.total,
    subTotal: b.subTotal,
    discount: b.discount,
    discountPercent: b.discountPercent,
  }) as unknown as Sale;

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
  // A discount on the whole bill, in %, up to the limit in Bill Settings.
  const maxDiscount = useStore((s) => s.receipt)?.maxDiscountPercent ?? 10;
  const [discText, setDiscText] = useState('');
  const discountRef = useRef<HTMLInputElement>(null);
  // Who is at the counter.
  const me = useStore((s) => s.userDetails);
  // The open shift and its drawer (shared with the header). Sales happen only
  // in an open shift: the pharmacist's own, or any shift for an admin.
  const drawer = useStore((s) => s.shift);
  const setDrawer = useStore((s) => s.setShift);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const loadDrawer = () => getDrawer().then((res) => res.success && setDrawer(res.data));
  const canWork = !!drawer && (me?.role === 'admin' || drawer.openedBy.id === me?.id);
  // At a bill counter the sale is sent to the cash counter as a bill.
  const billMode = canWork && counterOf(drawer) === 'bill';
  const cashMode = canWork && !billMode;
  // Cash counter: the bills waiting to be paid, and the one open in the sale.
  const [pending, setPending] = useState<Bill[]>([]);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [bill, setBill] = useState<Bill | null>(null);
  const seenBills = useRef<Set<string> | null>(null);
  // Bills on hold (both counters). The one on screen is the live state above;
  // it is copied into its slot as it changes.
  const queue = usePosQueue();
  const queueReady = useRef(false);
  const closeArmed = useRef(0);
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
  // The last sale (or sent bill) to print: it stays on the page, print-only,
  // while the screen is already clear for the next customer.
  const [sheet, setSheet] = useState<{ key: string; sale: Sale; unpaid: boolean } | null>(null);
  const [autoPrint, setAutoPrint] = useState(readAutoPrint);
  const printedId = useRef<string | null>(null);
  // One id per sale attempt so a double submit is recorded once.
  const requestId = useRef(newRequestId());

  const searchRef = useRef<HTMLInputElement>(null);
  const doctorRef = useRef<HTMLInputElement>(null);
  const patientRef = useRef<HTMLInputElement>(null);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);
  const boxRefs = useRef<(HTMLInputElement | null)[]>([]);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  const { qty: prefixQty, box: prefixBox, given: prefixGiven, text } = parseQuery(query);
  const debounced = useDebounce(text, 150);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  useEffect(() => {
    getDoctors().then((res) => res.success && setDoctors(res.data));
    loadNextInvoiceNo();
    loadDrawer();
    focusSearch();
  }, []);

  const loadPending = () =>
    getBills({ status: 'pending' }).then((res) => {
      if (!res.success) return;
      setPending(res.data);
      // Tell the cashier about bills that just arrived.
      const ids = new Set(res.data.map((b) => b.id));
      if (seenBills.current) {
        const fresh = res.data.filter((b) => !seenBills.current!.has(b.id));
        if (fresh.length === 1)
          toast.info(`New bill ${fresh[0].billNo} from ${fresh[0].createdBy.name}: F3`, { toastId: `bill-${fresh[0].id}` });
        else if (fresh.length > 1) toast.info(`${fresh.length} new bills: F3`, { toastId: 'bills-new' });
      }
      seenBills.current = ids;
    });

  useEffect(() => {
    if (cashMode) loadPending();
    if (!cashMode) seenBills.current = null;
  }, [cashMode, billMode]);

  // ---- bills on hold ---------------------------------------------------------

  const snapshot = (): Omit<Slot, 'id'> => ({ cart, doctor, patient, discText, bill });
  const showSlot = (s: Slot) => {
    setCart(s.cart);
    setDoctor(s.doctor);
    setPatient(s.patient);
    setDiscText(s.discText);
    setBill(s.bill);
    setSelected(0);
    setQuery('');
    setResults([]);
    requestId.current = newRequestId();
    // Stock may have changed while it waited.
    if (s.cart.length)
      Promise.all(s.cart.map((l) => getMedicine(l.medicine.id))).then((fresh) =>
        setCart((c) =>
          c === s.cart ? c.map((l, i) => (fresh[i]?.success ? { ...l, medicine: fresh[i].data } : l)) : c,
        ),
      );
    focusSearch();
  };

  // Start from the queue of this user (another user, or none yet: a fresh one).
  useEffect(() => {
    if (!canWork || queueReady.current) return;
    const q = usePosQueue.getState();
    if (q.userId !== me?.id) q.reset(me?.id ?? null);
    const now = usePosQueue.getState();
    const s = now.slots[now.active];
    // A sale typed before the shift loaded stays on screen.
    if (s && !isEmptySlot(s)) showSlot(s);
    queueReady.current = true;
  }, [canWork]);

  useEffect(() => {
    if (canWork && queueReady.current) usePosQueue.getState().saveActive(snapshot());
  }, [cart, doctor, patient, discText, bill, canWork]);

  // Go to slot i of list; empty slots left behind are dropped.
  const goToSlot = (list: Slot[], i: number) => {
    const target = list[i];
    const kept = list.filter((s, j) => j === i || !isEmptySlot(s));
    const at = kept.indexOf(target);
    usePosQueue.getState().setQueue(kept, at);
    showSlot(target);
  };
  const withCurrent = () => {
    const q = usePosQueue.getState();
    return q.slots.map((s, i) => (i === q.active ? { ...s, ...snapshot() } : s));
  };

  // Held bills other than the one on screen.
  const heldCount = () => {
    const q = usePosQueue.getState();
    return q.slots.filter((s, i) => i !== q.active && !isEmptySlot(s)).length;
  };

  const switchSlot = (i: number) => {
    const q = usePosQueue.getState();
    if (i === q.active || i >= q.slots.length) return;
    goToSlot(withCurrent(), i);
  };

  // Alt+N: hold the sale on screen and start a new one.
  const holdAndNew = () => {
    const q = usePosQueue.getState();
    const list = withCurrent();
    if (isEmptySlot(list[q.active])) {
      toast.info('This bill is empty: add medicines, or switch with Alt+1…9', { toastId: 'slot-empty' });
      return;
    }
    const empty = list.findIndex(isEmptySlot);
    if (empty >= 0) return goToSlot(list, empty);
    if (list.length >= MAX_SLOTS) {
      toast.error(`At most ${MAX_SLOTS} bills can be open: finish or close one first`);
      return;
    }
    goToSlot([...list, emptySlot()], list.length);
    toast.info(`Bill ${q.active + 1} is on hold: Alt+${q.active + 1} brings it back`, { toastId: 'slot-held' });
  };

  // Alt+W twice: close the bill on screen (a pending bill goes back to the queue).
  const closeSlot = () => {
    const q = usePosQueue.getState();
    const list = withCurrent();
    const cur = list[q.active];
    if (!isEmptySlot(cur) && Date.now() - closeArmed.current > 3000) {
      closeArmed.current = Date.now();
      toast.warn(`Press Alt+W again to close bill ${q.active + 1}`, { toastId: 'slot-close' });
      return;
    }
    closeArmed.current = 0;
    const rest = list.filter((_, i) => i !== q.active);
    if (rest.length === 0) {
      usePosQueue.getState().setQueue([emptySlot()], 0);
      showSlot(usePosQueue.getState().slots[0]);
      return;
    }
    goToSlot(rest, Math.min(q.active, rest.length - 1));
  };

  // Other counters take numbers too: keep the preview current so two screens
  // do not keep showing the same number. The server still decides the real one.
  // The cash counter also checks for new bills; a bill counter for paid ones.
  const pollRef = useRef(() => {});
  pollRef.current = () => {
    if (cashMode) {
      loadNextInvoiceNo();
      loadPending();
    } else if (billMode) loadDrawer();
  };
  useEffect(() => {
    const refresh = () => document.visibilityState === 'visible' && pollRef.current();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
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

  // Empty counts as 0; anything else must be a whole number.
  const countOf = (v: string) => (v.trim() === '' ? 0 : Number(v));
  const qtyOf = (l: Line) => countOf(l.qty);
  const boxesOf = (l: Line) => (hasBox(l.medicine) ? countOf(l.boxes) : 0);
  const packOf = (l: Line) => l.medicine.packSize ?? 0;
  // Units the line takes from stock, boxes included.
  const unitsOfLine = (l: Line) => (qtyOf(l) || 0) + (boxesOf(l) || 0) * packOf(l);
  const lineError = (l: Line) => {
    const q = qtyOf(l);
    const b = boxesOf(l);
    if (!Number.isInteger(q) || q < 0 || !Number.isInteger(b) || b < 0) return 'Whole number';
    if (q + b === 0) return 'Whole number';
    const avail = l.medicine.availableQty;
    if (unitsOfLine(l) > avail) return `Only ${hasBox(l.medicine) ? packText(avail, packOf(l)) : avail}`;
    return '';
  };
  // Boxes at the box price, loose units at the unit price.
  const lineTotal = (l: Line) =>
    (qtyOf(l) || 0) * l.medicine.salePrice + (boxesOf(l) || 0) * (l.medicine.boxPrice ?? 0);
  const subTotal = round2(cart.reduce((s, l) => s + (lineError(l) ? 0 : lineTotal(l)), 0));
  const discNum = discText.trim() === '' ? 0 : Number(discText);
  const discAmt = !Number.isFinite(discNum) || discNum < 0 ? 0 : round2((subTotal * discNum) / 100);
  const discError =
    discText.trim() === ''
      ? ''
      : !Number.isFinite(discNum) || discNum < 0
        ? 'Enter 0 or more'
        : maxDiscount === 0 && discNum > 0
          ? 'Discounts are off'
          : discNum > maxDiscount
            ? `Max ${maxDiscount}%`
            : '';
  const discount = discError ? 0 : discAmt;
  const total = round2(subTotal - discount);
  const units = cart.reduce((s, l) => s + unitsOfLine(l), 0);
  const lineText = (l: Line) => {
    const b = boxesOf(l) || 0;
    const q = qtyOf(l) || 0;
    return b ? (q ? `${b} box + ${q}` : `${b} box`) : `${q}`;
  };

  // Put the cursor in the line's Box input (Unit when it has no box), selected,
  // so typing a number replaces the 0.
  const focusCount = (idx: number, m: Medicine) =>
    setTimeout(() => ((hasBox(m) ? boxRefs : qtyRefs).current[idx] ?? qtyRefs.current[idx])?.select(), 30);

  const addMedicine = (m: Medicine, qty: number, asBox = false, given = true) => {
    if (m.availableQty === 0) {
      toast.error(`${m.name} is out of stock`);
      return;
    }
    if (asBox && !hasBox(m)) {
      toast.error(`${m.name} is not sold by the box`);
      return;
    }
    const idx = cart.findIndex((l) => l.medicine.id === m.id);
    if (!given) {
      // No count typed: at 0, with the cursor in Box (or Unit) to type it. A
      // medicine already on the sale keeps its count and gets the cursor.
      if (idx < 0)
        setCart((c) => [...c, { medicine: m, qty: '0', boxes: hasBox(m) ? '0' : '' }]);
      const at = idx >= 0 ? idx : cart.length;
      setSelected(at);
      setQuery('');
      setResults([]);
      focusCount(at, m);
      return;
    }
    if (idx >= 0) {
      setCart((c) =>
        c.map((l, i) =>
          i !== idx
            ? l
            : asBox
              ? { ...l, boxes: String((countOf(l.boxes) || 0) + qty) }
              : { ...l, qty: String((qtyOf(l) || 0) + qty) },
        ),
      );
      setSelected(idx);
    } else {
      setCart((c) => [
        ...c,
        asBox ? { medicine: m, qty: '0', boxes: String(qty) } : { medicine: m, qty: String(qty), boxes: '' },
      ]);
      setSelected(cart.length);
    }
    setQuery('');
    setResults([]);
  };

  const setQty = (idx: number, qty: string) =>
    setCart((c) => c.map((l, i) => (i === idx ? { ...l, qty } : l)));
  const setBoxes = (idx: number, boxes: string) =>
    setCart((c) => c.map((l, i) => (i === idx ? { ...l, boxes } : l)));

  // + / − change the boxes on a line of boxes only, else the loose units.
  const bump = (idx: number, by: number) => {
    const l = cart[idx];
    if (!l) return;
    const max = l.medicine.availableQty;
    const byBox = (boxesOf(l) || 0) > 0 && (qtyOf(l) || 0) === 0;
    if (byBox) {
      const next = Math.max(1, (boxesOf(l) || 0) + by);
      if (by > 0 && next * packOf(l) > max) {
        toast.info(`Only ${packText(max, packOf(l))} of ${l.medicine.name} in stock`, { toastId: 'stock-max' });
        return;
      }
      setBoxes(idx, String(next));
      return;
    }
    const inBoxes = (boxesOf(l) || 0) * packOf(l);
    const next = Math.max(inBoxes > 0 ? 0 : 1, (qtyOf(l) || 0) + by);
    if (by > 0 && next + inBoxes > max) {
      toast.info(`Only ${max} of ${l.medicine.name} in stock`, { toastId: 'stock-max' });
      setQty(idx, String(Math.max(0, max - inBoxes)));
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
    if (discError) {
      toast.error(`Discount: ${discError}`);
      discountRef.current?.select();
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
    if (!billMode) loadNextInvoiceNo();
    setPayOpen(true);
  };

  // ---- bills ----------------------------------------------------------------

  const itemsOfCart = () =>
    cart.map((l) => ({
      medicineId: l.medicine.id,
      quantity: qtyOf(l),
      ...(boxesOf(l) ? { boxes: boxesOf(l) } : {}),
    }));

  // Bill counter: send the bill to the cash counter.
  const sendBill = async () => {
    if (submitting) return;
    setSubmitting(true);
    const res = await createBill({
      patientId: patient?.id ?? null,
      doctorId: doctor?.id ?? null,
      items: itemsOfCart(),
      ...(discount > 0 ? { discountPercent: discNum } : {}),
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
    const b = res.data;
    newSale();
    setSheet({ key: b.id, sale: billAsSale(b), unpaid: true });
    const held = heldCount();
    toast.success(
      `${b.billNo} sent to the cash counter · ${formatMoney(b.total)}${held ? ` · ${held} on hold (Alt+1…9)` : ''}`,
      { autoClose: 6000 },
    );
    loadDrawer();
  };

  // Cash counter: open a pending bill in the sale, with today's stock.
  const openBill = async (b: Bill) => {
    if (cashMode) {
      const q = usePosQueue.getState();
      const list = withCurrent();
      const at = list.findIndex((s) => s.bill?.id === b.id);
      if (at >= 0) {
        setPendingOpen(false);
        if (at !== q.active) goToSlot(list, at);
        return;
      }
      // The sale on screen is held, not replaced.
      if (!isEmptySlot(list[q.active])) {
        if (list.length >= MAX_SLOTS) {
          toast.error(`At most ${MAX_SLOTS} bills can be open: finish or close one first`);
          return;
        }
        const empty = list.findIndex(isEmptySlot);
        goToSlot(empty >= 0 ? list : [...list, emptySlot()], empty >= 0 ? empty : list.length);
      }
    }
    const meds = await Promise.all(b.items.map((l) => getMedicine(l.medicineId)));
    const missing = b.items.find((_, i) => !meds[i].success);
    if (missing) {
      toast.error(`${missing.medicineName} could not be loaded`);
      return;
    }
    setCart(
      b.items.map((l, i) => ({
        medicine: (meds[i] as { data: Medicine }).data,
        qty: String(l.quantity ?? 0),
        boxes: l.boxes ? String(l.boxes) : '',
      })),
    );
    setSelected(0);
    setQuery('');
    setResults([]);
    setDoctor(b.doctor ? (doctors.find((d) => d.id === b.doctor!.id) ?? ({ ...b.doctor, email: '', role: 'doctor' } as User)) : null);
    setPatient(b.patient ? ({ createdAt: '', ...b.patient } as Patient) : null);
    setDiscText(b.discountPercent ? String(b.discountPercent) : '');
    setBill(b);
    requestId.current = newRequestId();
    setPendingOpen(false);
    loadNextInvoiceNo();
    focusSearch();
  };

  // Put the open bill back in the queue: the sale on screen is cleared.
  const putBack = () => {
    setBill(null);
    setCart([]);
    setDoctor(null);
    setPatient(null);
    setDiscText('');
    focusSearch();
  };

  const onCancelBill = async (b: Bill) => {
    const res = await cancelBill(b.id);
    if (!res.success) toast.error(res.message);
    else toast.success(res.message ?? 'Bill cancelled');
    if (bill?.id === b.id) putBack();
    loadPending();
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
    if (billMode) return sendBill();
    if (submitting || cashBad) return;
    setSubmitting(true);
    const res = await createSale({
      patientId: patient?.id ?? null,
      doctorId: doctor?.id ?? null,
      items: cart.map((l) => ({
        medicineId: l.medicine.id,
        quantity: qtyOf(l),
        ...(boxesOf(l) ? { boxes: boxesOf(l) } : {}),
      })),
      paymentMethod: method,
      cashReceived: isCash ? cashNum : null,
      paymentRef: isCash ? undefined : payRef,
      ...(discount > 0 ? { discountPercent: discNum } : {}),
      ...(bill ? { billId: bill.id } : {}),
      clientRequestId: requestId.current,
    });
    setSubmitting(false);
    setPayOpen(false);
    if (!res.success) {
      toast.error(res.message);
      // Paid or cancelled meanwhile: it is no longer this sale's bill.
      if (bill && /already paid|cancelled/.test(res.message ?? '')) {
        setBill(null);
        loadPending();
      }
      refreshStock();
      focusSearch();
      return;
    }
    requestId.current = newRequestId();
    if (bill) loadPending();
    if (nextInvoiceNo && res.data.invoiceNo !== nextInvoiceNo)
      toast.info(`${nextInvoiceNo} was used by another counter: this bill is ${res.data.invoiceNo}`);
    const s = res.data;
    const change = isCash && cashNum !== null ? cashNum - s.grandTotal : null;
    // Straight back to an empty sale. A bill from the bill counter was printed
    // there, so paying it prints nothing.
    newSale();
    setSheet(s.bill ? null : { key: s.id, sale: s, unpaid: false });
    toast.success(
      [
        `${s.invoiceNo} · ${formatMoney(s.grandTotal)}`,
        change !== null ? `Change ${formatMoney(change)}` : '',
        s.bill ? `${s.bill.billNo} paid` : '',
        heldCount() ? `${heldCount()} on hold (Alt+1…9)` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      { autoClose: 8000 },
    );
    loadDrawer();
  };

  const newSale = () => {
    if (!billMode) loadNextInvoiceNo();
    setBill(null);
    setCart([]);
    setSelected(0);
    setQuery('');
    setResults([]);
    setDoctor(null);
    setPatient(null);
    setCash('');
    setDiscText('');
    focusSearch();
  };

  // The bill is rendered below (print-only), so printing needs no new tab.
  const printBill = () => window.print();

  // Print each completed sale (or sent bill) once, as soon as it is on the page.
  useEffect(() => {
    if (!sheet || !autoPrint || printedId.current === sheet.key) return;
    printedId.current = sheet.key;
    const t = setTimeout(printBill, 150);
    return () => clearTimeout(t);
  }, [sheet, autoPrint]);

  const toggleAutoPrint = (on: boolean) => {
    setAutoPrint(on);
    localStorage.setItem(AUTO_PRINT_KEY, on ? '1' : '0');
  };

  // ---- keyboard -----------------------------------------------------------

  // Screen-wide keys; dialogs handle their own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (payOpen || newPatientName !== null || returnOpen || drawerOpen || pendingOpen) return;
      if (!canWork) return; // the start-shift panel handles its own keys
      if (canWork && e.altKey && !e.ctrlKey && !e.metaKey) {
        const digit = /^Digit([1-9])$/.exec(e.code);
        if (digit) {
          e.preventDefault();
          switchSlot(Number(digit[1]) - 1);
          return;
        }
        if (e.code === 'KeyN') {
          e.preventDefault();
          holdAndNew();
          return;
        }
        if (e.code === 'KeyW') {
          e.preventDefault();
          closeSlot();
          return;
        }
      }
      if (e.key === 'F9') {
        e.preventDefault();
        setDrawerOpen(true);
      } else if (e.key === 'F6' && cashMode) {
        e.preventDefault();
        setReturnOpen(true);
      } else if (e.key === 'F3' && cashMode) {
        e.preventDefault();
        loadPending();
        setPendingOpen(true);
      } else if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        doctorRef.current?.focus();
      } else if (e.key === 'F8') {
        e.preventDefault();
        patientRef.current?.focus();
      } else if (e.key === 'F7') {
        e.preventDefault();
        discountRef.current?.select();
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
        if (m) addMedicine(m, prefixQty, prefixBox, prefixGiven);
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
    } else if (e.key === '/' && cart.length) {
      e.preventDefault();
      if (hasBox(cart[selected]?.medicine)) boxRefs.current[selected]?.select();
      else toast.info(`${cart[selected]?.medicine.name} is not sold by the box`, { toastId: 'no-box' });
    } else if (e.key === 'Delete' && cart.length) {
      e.preventDefault();
      removeLine(selected);
    }
  };

  const onQtyKey =
    (idx: number, col: 'qty' | 'box' = 'qty') => (e: React.KeyboardEvent<HTMLInputElement>) => {
      const refs = col === 'box' ? boxRefs : qtyRefs;
      if (e.key === 'Delete') {
        // Del clears the count to 0 (selected, to type a new one); on a 0 it
        // removes the line, as Del does from the search box.
        e.preventDefault();
        const l = cart[idx];
        if (!l) return;
        const cur = (col === 'box' ? l.boxes : l.qty).trim();
        if (cur !== '' && cur !== '0') {
          (col === 'box' ? setBoxes : setQty)(idx, '0');
          setTimeout(() => refs.current[idx]?.select(), 0);
        } else {
          removeLine(idx);
          focusSearch();
        }
      } else if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        focusSearch();
      } else if (
        (e.key === 'ArrowLeft' && col === 'qty' && hasBox(cart[idx]?.medicine)) ||
        (e.key === 'ArrowRight' && col === 'box')
      ) {
        // Left / right: between the Box and the Unit box of the same line.
        e.preventDefault();
        (col === 'qty' ? boxRefs : qtyRefs).current[idx]?.select();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next =
          e.key === 'ArrowDown'
            ? Math.min(cart.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        setSelected(next);
        (refs.current[next] ?? qtyRefs.current[next])?.select();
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
      {sheet && (
        <div className="print-only">
          <InvoiceSheet key={sheet.key} sale={sheet.sale} unpaid={sheet.unpaid} />
        </div>
      )}
      {/* Large screens: fills the screen like a till; only the cart and the
          side panel scroll inside. */}
      <div className="no-print flex flex-col xl:h-full">
        <div className="mb-3 flex shrink-0 flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-black dark:text-white">
              {billMode ? 'New Bill' : 'New Sale'}
            </h2>
            <p className="text-sm text-body">
              {billMode
                ? 'Bill counter — bills go to the cash counter for payment'
                : 'Keyboard point of sale — shortcuts on the right'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-lg border border-stroke bg-white px-4 py-2 text-sm dark:border-strokedark dark:bg-boxdark">
              <span className="font-semibold text-black dark:text-white">
                {me?.name}
              </span>
              {drawer && (
                <span className={`badge ml-2 ${SHIFT[drawer.shift].className}`}>
                  {SHIFT[drawer.shift].label}
                  {drawer.openedBy.id !== me?.id ? ` · ${drawer.openedBy.name}` : ''}
                </span>
              )}
              {drawer && (
                <span className={`badge ml-1.5 ${COUNTER[counterOf(drawer)].className}`}>
                  {COUNTER[counterOf(drawer)].label}
                </span>
              )}
            </div>
            {billMode && (
              <button
                className="btn-outline"
                tabIndex={-1}
                onClick={() => setDrawerOpen(true)}
                title="Your bills this shift and closing it"
              >
                Bills {drawer!.summary.billsCount ?? 0} · Close shift
                <kbd className="kbd ml-1">F9</kbd>
              </button>
            )}
            {cashMode && (
              <>
                <button
                  className={pending.length ? 'btn-primary' : 'btn-outline'}
                  tabIndex={-1}
                  onClick={() => {
                    loadPending();
                    setPendingOpen(true);
                  }}
                  title="Bills sent by the bill counter, waiting for payment"
                >
                  <InboxStackIcon className="h-4 w-4" />
                  Pending bills
                  <span className={`rounded-full px-2 text-xs font-bold ${pending.length ? 'bg-white text-primary' : 'bg-gray-2 text-body dark:bg-meta-4'}`}>
                    {pending.length}
                  </span>
                  <kbd className="kbd ml-1">F3</kbd>
                </button>
                <button
                  className="btn-outline"
                  tabIndex={-1}
                  onClick={() => setDrawerOpen(true)}
                  title="Drawer balance, cash in / out and closing the shift"
                >
                  <BanknotesIcon className="h-4 w-4" />
                  Drawer {formatMoney(drawer!.summary.expectedCash)}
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
              {prefixGiven && (
                <p className="mt-1 text-xs font-medium text-primary">
                  Adding {prefixQty} {prefixBox ? 'box(es)' : 'units'}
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
                            if (!out) addMedicine(m, prefixQty, prefixBox, prefixGiven);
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
                              {hasBox(m) && m.boxPrice != null && (
                                <span className={`font-normal ${i === highlight && !out ? 'text-white/80' : 'text-body'}`}>
                                  {' '}· box {formatMoney(m.boxPrice)}
                                </span>
                              )}
                            </span>
                            <span
                              className={`block text-xs ${i === highlight && !out ? 'text-white/80' : 'text-body'}`}
                            >
                              {out
                                ? 'Out of stock'
                                : `${hasBox(m) ? packText(m.availableQty, m.packSize) : m.availableQty} in stock`}
                              {inCart ? ` · ${lineText(inCart)} in sale` : ''}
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
              {/* Bills on hold: one tab each, Alt+1…9 */}
              {canWork && (
                <div
                  role="tablist"
                  aria-label="Bills on hold"
                  className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-stroke px-3 py-1.5 dark:border-strokedark"
                >
                  {queue.slots.map((s, i) => {
                    const on = i === queue.active;
                    return (
                      <button
                        key={s.id}
                        role="tab"
                        aria-selected={on}
                        tabIndex={-1}
                        onClick={() => switchSlot(i)}
                        title={`Alt+${i + 1}`}
                        className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                          on
                            ? 'border-primary bg-primary text-white'
                            : 'border-stroke text-body hover:border-primary/50 dark:border-strokedark'
                        }`}
                      >
                        <span className={`font-bold ${on ? '' : 'text-black dark:text-white'}`}>{i + 1}</span>
                        <span className="max-w-[9rem] truncate">{slotLabel(s)}</span>
                        {s.cart.length > 0 && <span className="tabular-nums opacity-80">{formatMoney(slotTotal(s))}</span>}
                        {!on && !isEmptySlot(s) && <span className="rounded bg-warning/15 px-1 text-[10px] font-semibold text-[#B45309]">hold</span>}
                      </button>
                    );
                  })}
                  <button
                    tabIndex={-1}
                    onClick={holdAndNew}
                    disabled={queue.slots.length >= MAX_SLOTS && !queue.slots.some(isEmptySlot)}
                    className="flex shrink-0 items-center gap-1 rounded-md border border-dashed border-stroke px-2.5 py-1 text-xs text-body hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-strokedark"
                    title="Hold this bill and start a new one · Alt+1…9 switch · Alt+W twice closes the one on screen"
                  >
                    + New <kbd className="kbd !px-1 !py-0 !text-[10px]">Alt+N</kbd>
                  </button>
                </div>
              )}
              <div className="flex shrink-0 items-center justify-between border-b border-stroke px-4 py-2.5 text-sm dark:border-strokedark">
                {billMode ? (
                  <span className="text-body">
                    New bill <span className="text-xs">· paid at the cash counter</span>
                  </span>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <span>
                      <span className="text-body">Invoice </span>
                      <span className="font-semibold text-black dark:text-white">
                        {nextInvoiceNo || '…'}
                      </span>
                    </span>
                    {bill && (
                      <span className="badge bg-primary/10 text-primary" aria-label={`Paying ${bill.billNo}`}>
                        {bill.billNo} · from {bill.createdBy.name}
                        <button
                          tabIndex={-1}
                          className="ml-1 rounded hover:bg-primary/20"
                          onClick={putBack}
                          title="Put the bill back in the queue (clears the sale)"
                          aria-label={`Put ${bill.billNo} back`}
                        >
                          <XMarkIcon className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )}
                  </span>
                )}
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
                  <table className="table-simple min-w-[700px] table-fixed tabular-nums">
                    <thead className="sticky top-0 z-1">
                      <tr>
                        <th className="w-10 !px-3">#</th>
                        <th>Medicine</th>
                        <th className="w-20 !px-3 text-right">Stock</th>
                        <th className="w-24 !px-3 text-right">Price</th>
                        <th className="w-40 !px-3">Qty <span className="font-normal text-body">(box · unit)</span></th>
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
                              {hasBox(l.medicine) && (
                                <span className="block whitespace-nowrap text-xs text-body" title={`Box of ${packOf(l)}`}>
                                  {Math.floor(l.medicine.availableQty / packOf(l))} box
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap !px-3 text-right">
                              {formatMoney(l.medicine.salePrice)}
                              {hasBox(l.medicine) && (
                                <span className="block text-xs text-body">box {formatMoney(l.medicine.boxPrice ?? 0)}</span>
                              )}
                            </td>
                            <td>
                              {/* The unit input always sits on the right, so the columns line up */}
                              <div className="flex gap-1.5">
                                {hasBox(l.medicine) ? (
                                  <input
                                    ref={(el) => (boxRefs.current[i] = el)}
                                    type="number"
                                    min={0}
                                    className={`input w-1/2 px-2 py-1.5 ${err ? 'input-error' : ''}`}
                                    value={l.boxes}
                                    placeholder="Box"
                                    title={err || `Boxes of ${packOf(l)}`}
                                    onFocus={() => setSelected(i)}
                                    onChange={(e) => setBoxes(i, e.target.value)}
                                    onKeyDown={onQtyKey(i, 'box')}
                                    aria-label={`Boxes of ${l.medicine.name}`}
                                  />
                                ) : (
                                  <span className="w-1/2" aria-hidden />
                                )}
                                <input
                                  ref={(el) => (qtyRefs.current[i] = el)}
                                  type="number"
                                  min={0}
                                  max={l.medicine.availableQty}
                                  className={`input w-1/2 px-2 py-1.5 ${err ? 'input-error' : ''}`}
                                  value={l.qty}
                                  placeholder="Unit"
                                  title={err || undefined}
                                  onFocus={() => setSelected(i)}
                                  onChange={(e) => setQty(i, e.target.value)}
                                  onKeyDown={onQtyKey(i)}
                                  aria-label={`Quantity of ${l.medicine.name}`}
                                />
                              </div>
                            </td>
                            {/* The error sits in the Total cell, so the row keeps its height */}
                            <td
                              className={`whitespace-nowrap !px-3 text-right font-medium ${err ? 'text-sm text-danger' : 'text-black dark:text-white'}`}
                            >
                              {err || formatMoney(lineTotal(l))}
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

          {/* Side panel: fits the screen, nothing scrolls */}
          <div className="flex flex-col gap-3 xl:min-h-0 xl:overflow-hidden">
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
              {/* Discount on the bill: % or Rs, up to the limit in Bill Settings */}
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-body">Subtotal</span>
                <span className="tabular-nums text-black dark:text-white">{formatMoney(subTotal)}</span>
              </div>
              <div className="mb-1 flex items-center gap-2">
                <label htmlFor="pos-discount" className="flex items-center gap-1.5 text-sm text-body">
                  Discount <kbd className="kbd">F7</kbd>
                </label>
                <div className="ml-auto flex items-center gap-1.5">
                  <input
                    id="pos-discount"
                    ref={discountRef}
                    type="number"
                    min={0}
                    step="any"
                    inputMode="decimal"
                    disabled={maxDiscount === 0}
                    aria-label="Discount in percent"
                    className={`input h-8 w-20 px-2 py-1 text-right text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${discError ? 'input-error' : ''}`}
                    placeholder="0"
                    value={discText}
                    onChange={(e) => setDiscText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        openPay();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        focusSearch();
                      }
                    }}
                  />
                  <span className="text-sm font-semibold text-body">%</span>
                </div>
              </div>
              <p className={`mb-2 h-4 text-right text-xs ${discError ? 'font-medium text-danger' : 'text-body'}`}>
                {discError ||
                  (discount > 0
                    ? `− ${formatMoney(discount)}`
                    : maxDiscount === 0
                      ? 'Discounts are off in Bill Settings'
                      : `Up to ${maxDiscount}%`)}
              </p>
              <div className="flex items-baseline justify-between border-t border-stroke pt-2 dark:border-strokedark">
                <span className="text-body">Total</span>
                <span className="text-title-lg font-bold text-black dark:text-white">
                  {formatMoney(total)}
                </span>
              </div>
              <button
                className="btn-primary mt-2.5 w-full py-2.5 text-base"
                onClick={openPay}
                disabled={cart.length === 0}
              >
                {billMode ? 'Send to cash counter' : bill ? `Pay ${bill.billNo}` : 'Pay'}{' '}
                <kbd className="kbd ml-2">F10</kbd>
              </button>
              <label
                className="mt-2.5 flex cursor-pointer items-center gap-2 text-sm text-body"
                title={billMode ? undefined : 'Bills from the bill counter were printed there: paying them prints nothing'}
              >
                <input
                  type="checkbox"
                  tabIndex={-1}
                  className="h-4 w-4 accent-primary"
                  checked={autoPrint}
                  onChange={(e) => toggleAutoPrint(e.target.checked)}
                />
                {billMode ? 'Print the bill after sending it' : 'Print the bill after each sale'}
              </label>
            </div>

            {/* A short screen scrolls only this card, never the page or the panel */}
            <div className="card p-3 xl:min-h-0 xl:shrink xl:overflow-y-auto">
              <h3 className="mb-1.5 text-sm font-semibold text-black dark:text-white">
                Keyboard
              </h3>
              <dl className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] [&_kbd]:px-1 [&_kbd]:py-0 [&_kbd]:text-[10px]">
                {shortcutsFor(billMode).map(([k, v]) => (
                  <div key={k + v} className="flex items-center gap-1">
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
        title={billMode ? 'Send to the cash counter' : bill ? `Payment · ${bill.billNo}` : 'Payment'}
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
            if (e.ctrlKey || e.metaKey || billMode) return;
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
            {discount > 0 ? `Subtotal ${formatMoney(subTotal)} − discount ${formatMoney(discount)} · ` : ''}
            {cart.length} item(s){doctor ? ` · ${doctor.name}` : ''}
            {patient ? ` · ${patient.name}` : ''}
          </div>
          {billMode ? (
            <p className="rounded-md bg-gray-2 px-3 py-2 text-sm text-body dark:bg-meta-4">
              The cash counter gets this bill and takes the payment. Nothing is
              taken from stock until it is paid.
            </p>
          ) : (
          <>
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
          </>
          )}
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
              autoFocus={billMode}
              className="btn-primary"
              disabled={submitting || (!billMode && cashBad)}
            >
              {submitting ? 'Saving…' : billMode ? 'Send bill' : 'Complete sale'}{' '}
              <kbd className="kbd ml-1">Enter</kbd>
            </button>
          </div>
        </form>
      </Modal>

      <PendingBills
        isOpen={pendingOpen}
        bills={pending}
        openHere={Object.fromEntries(
          queue.slots.flatMap((s, i) => (s.bill ? [[s.bill.id, i + 1]] : [])),
        )}
        close={() => {
          setPendingOpen(false);
          focusSearch();
        }}
        onOpen={openBill}
        onCancel={onCancelBill}
      />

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
