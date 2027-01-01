import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { MagnifyingGlassIcon, PaperAirplaneIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import SelectMenu from '../../components/SelectMenu';
import SuggestInput from '../../components/SuggestInput';
import Loader from '../../common/Loader';
import UnitToggle, { type QtyUnit } from '../../components/UnitToggle';
import { formatMoney, hasBox, packText } from '../../utils/common';
import { DOSAGE_FORMS } from '../../constants';
import { getMedicines } from '../../services/medicines';
import { createSplitRequests } from '../../services/purchaseRequests';
import { getVendorOptions } from '../../services/vendors';
import { MoveVendorMenu, VendorSections, choiceFor, groupByVendor, priceOf, priceText } from '../../components/VendorPicker';
import type { DosageForm, Medicine, VendorOptions } from '../../types';

// Admin: an order made by hand, sent straight to a vendor. Medicines are picked
// from the inventory, and new ones (not in it yet) can be written in; those are
// added to the inventory, with a sale price, when the order is received.
// Each medicine goes to its own vendor (its default, else the lowest price,
// else who supplies its company): one order is sent to each vendor.

// packSize: units per box of a new medicine ('' = sold in units only).
type NewMed = { name: string; company: string; formula: string; strength: string; dosageForm: DosageForm | ''; packSize: string };
// unit: ordered in units or in whole boxes (a medicine with a box size).
// vendorId: undefined until the suggestion arrives; '' = none found yet.
type Line =
  | { key: string; kind: 'stock'; medicine: Medicine; qty: string; unit: QtyUnit; vendorId?: string }
  | { key: string; kind: 'new'; med: NewMed; qty: string; unit: QtyUnit; vendorId?: string };
const lineRef = (l: Line) => (l.kind === 'stock' ? { medicineId: l.medicine.id, company: l.medicine.company } : { company: l.med.company });

const EMPTY_NEW: NewMed = { name: '', company: '', formula: '', strength: '', dosageForm: '', packSize: '' };
const newBox = (n: NewMed) => {
  const v = Number(n.packSize);
  return n.packSize.trim() !== '' && Number.isInteger(v) && v >= 2 && v <= 10000 ? v : 0;
};
// Units per box of a line's medicine (0: none).
const boxOf = (l: Line) => (l.kind === 'stock' ? (hasBox(l.medicine) ? l.medicine.packSize! : 0) : newBox(l.med));
const sizeOf = (l: Line) => (l.unit === 'box' && boxOf(l) ? boxOf(l) : 1);
const qtyBad = (s: string) => !/^\d+$/.test(s.trim()) || Number(s) < 1;
const keyOf = (name: string, company: string, strength: string) =>
  [name, company, strength].map((s) => s.trim().toLowerCase()).join('|');
const label = (m: { name: string; strength?: string }) => [m.name, m.strength].filter(Boolean).join(' ');
// Enough to bring it back above its minimum, else 10.
const suggestQty = (m: Medicine) => String(Math.max(10, m.minStock * 2 - m.availableQty));

const NewVendorOrder = () => {
  const navigate = useNavigate();
  const [meds, setMeds] = useState<Medicine[] | null>(null);
  const [opts, setOpts] = useState<VendorOptions | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState<NewMed | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getMedicines().then((res) => {
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setMeds(res.data);
    });
  }, []);

  // Each line's vendors and the suggested one; asked again when lines change.
  const idsKey = [...new Set(lines.flatMap((l) => (l.kind === 'stock' ? [l.medicine.id] : [])))].sort().join(',');
  const coKey = [...new Set(lines.flatMap((l) => (l.kind === 'new' ? [l.med.company] : [])))].sort().join(',');
  useEffect(() => {
    getVendorOptions(idsKey ? idsKey.split(',') : [], coKey ? coKey.split(',') : []).then((res) => {
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setOpts(res.data);
      setLines((ls) => ls.map((l) => (l.vendorId === undefined ? { ...l, vendorId: choiceFor(res.data, lineRef(l))?.chosen.vendorId ?? '' } : l)));
    });
  }, [idsKey, coKey]);
  // A line added for a medicine or company already asked about.
  useEffect(() => {
    if (!opts || !lines.some((l) => l.vendorId === undefined && choiceFor(opts, lineRef(l)))) return;
    setLines((ls) =>
      ls.map((l) => {
        const c = l.vendorId === undefined ? choiceFor(opts, lineRef(l)) : null;
        return c ? { ...l, vendorId: c.chosen.vendorId ?? '' } : l;
      }),
    );
  }, [opts, lines]);

  const picked = useMemo(() => new Set(lines.flatMap((l) => (l.kind === 'stock' ? [l.medicine.id] : []))), [lines]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !meds) return [];
    return meds
      .filter((m) => !picked.has(m.id))
      .filter((m) => [m.name, m.brandName, m.company, m.formula].some((s) => s?.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [search, meds, picked]);
  const companies = useMemo(() => [...new Set((meds ?? []).map((m) => m.company))].sort(), [meds]);
  const formulas = useMemo(() => [...new Set((meds ?? []).map((m) => m.formula))].sort(), [meds]);

  // A medicine with a box size is ordered by the box at first.
  const addStock = (m: Medicine) => {
    const box = hasBox(m) ? m.packSize! : 0;
    const qty = box ? String(Math.max(1, Math.ceil(Number(suggestQty(m)) / box))) : suggestQty(m);
    setLines((ls) => [...ls, { key: m.id, kind: 'stock', medicine: m, qty, unit: box ? 'box' : 'unit' }]);
    setSearch('');
    setActive(0);
    searchRef.current?.focus();
  };

  // A new medicine must not already be in the inventory or on this order.
  const newProblem = (n: NewMed) => {
    if (!n.name.trim() || !n.company.trim() || !n.formula.trim()) return 'Name, company and formula are needed';
    if (n.packSize.trim() !== '' && !newBox(n)) return 'Units per box: a whole number from 2 to 10000, or empty';
    const k = keyOf(n.name, n.company, n.strength);
    const inStock = meds?.find((m) => keyOf(m.name, m.company, m.strength ?? '') === k);
    if (inStock) return `${label(inStock)} by ${inStock.company} is already in the inventory: search for it above`;
    if (lines.some((l) => l.kind === 'new' && keyOf(l.med.name, l.med.company, l.med.strength) === k))
      return 'This new medicine is already on the order';
    return '';
  };
  const addNew = () => {
    if (!adding || newProblem(adding)) return;
    const med = { ...adding, name: adding.name.trim(), company: adding.company.trim(), formula: adding.formula.trim(), strength: adding.strength.trim() };
    const box = newBox(med);
    setLines((ls) => [...ls, { key: `new-${crypto.randomUUID()}`, kind: 'new', med, qty: box ? '1' : '10', unit: box ? 'box' : 'unit' }]);
    setAdding(null);
  };

  const setQty = (key: string, qty: string) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, qty } : l)));
  const setUnit = (key: string, unit: QtyUnit) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, unit } : l)));
  const remove = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));
  const anyBad = lines.some((l) => qtyBad(l.qty));
  const units = lines.reduce((n, l) => n + (qtyBad(l.qty) ? 0 : Number(l.qty) * sizeOf(l)), 0);
  const noVendor = lines.some((l) => !l.vendorId);
  const vendors = opts?.vendors ?? [];
  const setVendor = (key: string, vendorId: string) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, vendorId } : l)));
  const groups = groupByVendor(
    lines.map((l) => {
      const p = priceOf(choiceFor(opts, lineRef(l)), l.vendorId ?? '');
      return { vendorId: l.vendorId ?? '', estimate: p == null || qtyBad(l.qty) ? null : p * sizeOf(l) * Number(l.qty) };
    }),
    vendors,
  );
  const estimateOf = (l: Line) => {
    const p = priceOf(choiceFor(opts, lineRef(l)), l.vendorId ?? '');
    return p == null || qtyBad(l.qty) ? null : p * sizeOf(l) * Number(l.qty);
  };
  const total = lines.reduce((t, l) => t + (estimateOf(l) ?? 0), 0);
  const canSend = !saving && !anyBad && !noVendor && lines.length > 0;

  const send = async () => {
    if (!canSend) return;
    setSaving(true);
    const res = await createSplitRequests({
      note: note.trim(),
      clientRequestId: requestId.current,
      items: lines.map((l) => ({
        ...(l.kind === 'stock'
          ? { medicineId: l.medicine.id, quantity: Number(l.qty), unit: sizeOf(l) > 1 ? ('box' as const) : ('unit' as const) }
          : {
              newMedicine: { ...l.med, dosageForm: l.med.dosageForm || undefined, packSize: newBox(l.med) || undefined },
              quantity: Number(l.qty),
              unit: sizeOf(l) > 1 ? ('box' as const) : ('unit' as const),
            }),
        vendorId: l.vendorId,
      })),
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Sent');
    navigate(res.data.length === 1 ? `/purchase-requests/${res.data[0].id}` : '/purchase-requests', { replace: true });
  };

  if (!meds) return <Loader fullScreen={false} />;

  const setNew = (k: keyof NewMed, v: string) => setAdding((a) => (a ? { ...a, [k]: v } : a));
  const problem = adding ? newProblem(adding) : '';

  return (
    <>
      <Breadcrumb
        back={{ to: '/purchase-requests', label: 'Purchase Requests' }}
        pageName="New vendor order"
        subtitle="Pick medicines; each goes to its default or cheapest vendor (change it if you like), one order per vendor"
        actions={
          <button className="btn-primary" onClick={send} disabled={!canSend}>
            <PaperAirplaneIcon className="h-4 w-4" />
            {saving
              ? 'Sending…'
              : groups.length > 1
                ? `Send ${groups.length} orders`
                : groups[0]?.vendorId
                  ? `Send to ${groups[0].name}`
                  : 'Send to vendor'}
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="card-header flex-wrap gap-3">
            <h3 className="card-title">Medicines</h3>
            <button className="btn-outline btn-sm" onClick={() => setAdding(adding ? null : { ...EMPTY_NEW })}>
              <PlusIcon className="h-4 w-4" /> New medicine (not in inventory)
            </button>
          </div>

          <div className="relative border-b border-stroke p-4 dark:border-strokedark">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input
              ref={searchRef}
              autoFocus
              className="input pl-9"
              placeholder="Search the inventory: name, company or formula…"
              value={search}
              role="combobox"
              aria-expanded={matches.length > 0}
              onChange={(e) => {
                setSearch(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (!matches.length) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => (a + 1) % matches.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => (a - 1 + matches.length) % matches.length);
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  addStock(matches[active]);
                } else if (e.key === 'Escape') {
                  setSearch('');
                }
              }}
            />
            {matches.length > 0 && (
              <ul role="listbox" className="absolute left-4 right-4 top-full z-20 -mt-2 max-h-80 overflow-y-auto rounded-md border border-stroke bg-white shadow-lg dark:border-strokedark dark:bg-boxdark">
                {matches.map((m, i) => (
                  <li key={m.id} role="option" aria-selected={i === active}>
                    <button
                      type="button"
                      className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm ${i === active ? 'bg-primary-light/50 dark:bg-meta-4' : ''}`}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => addStock(m)}
                    >
                      <span>
                        <span className="block font-medium text-black dark:text-white">{label(m)} {m.dosageForm}</span>
                        <span className="block text-xs text-body">{m.company} · {m.formula}</span>
                      </span>
                      <span className={`text-xs ${m.isLowStock ? 'text-danger' : 'text-body'}`}>
                        {m.availableQty} in stock{m.isLowStock ? ' · low' : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {search.trim() && matches.length === 0 && (
              <p className="mt-2 text-xs text-body">
                Not in the inventory.{' '}
                <button
                  type="button"
                  className="text-primary underline"
                  onClick={() => {
                    setAdding({ ...EMPTY_NEW, name: search.trim() });
                    setSearch('');
                  }}
                >
                  Add “{search.trim()}” as a new medicine
                </button>
              </p>
            )}
          </div>

          {adding && (
            <div className="border-b border-stroke bg-gray-2 p-4 dark:border-strokedark dark:bg-meta-4">
              <p className="mb-3 text-sm font-semibold text-black dark:text-white">New medicine</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="label">Name *</label>
                  <input className="input" autoFocus placeholder="e.g. Zyrtec" value={adding.name} onChange={(e) => setNew('name', e.target.value)} />
                </div>
                <div>
                  <label className="label">Company *</label>
                  <SuggestInput value={adding.company} onChange={(v) => setNew('company', v)} suggestions={companies} placeholder="e.g. GSK" />
                </div>
                <div>
                  <label className="label">Formula *</label>
                  <SuggestInput value={adding.formula} onChange={(v) => setNew('formula', v)} suggestions={formulas} placeholder="e.g. Cetirizine" />
                </div>
                <div>
                  <label className="label">Strength</label>
                  <input className="input" placeholder="e.g. 500mg" value={adding.strength} onChange={(e) => setNew('strength', e.target.value)} />
                </div>
                <div>
                  <label className="label">Dosage form</label>
                  <SelectMenu
                    aria-label="Dosage form"
                    value={adding.dosageForm}
                    onChange={(v) => setNew('dosageForm', v)}
                    placeholder="Choose a form"
                    options={[{ value: '' as DosageForm | '', label: 'Not set' }, ...DOSAGE_FORMS.map((d) => ({ value: d, label: d }))]}
                  />
                </div>
                <div>
                  <label className="label">Units per box</label>
                  <input
                    className="input"
                    type="number"
                    min={2}
                    step={1}
                    placeholder="Empty: units only"
                    value={adding.packSize}
                    onChange={(e) => setNew('packSize', e.target.value)}
                  />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className={`h-4 text-xs text-danger ${problem && (adding.name || adding.company) ? '' : 'invisible'}`}>{problem}</p>
                  <p className="mt-1 text-xs text-body">
                    It joins the inventory when the order is received: its cost comes from the vendor's bill and you set its sale price then.
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button className="btn-outline" onClick={() => setAdding(null)}>Cancel</button>
                  <button className="btn-primary whitespace-nowrap" onClick={addNew} disabled={!!problem}>
                    <PlusIcon className="h-4 w-4" /> Add to order
                  </button>
                </div>
              </div>
            </div>
          )}

          {lines.length === 0 ? (
            <EmptyState text="Search above to add medicines to the order" />
          ) : !opts || lines.some((l) => l.vendorId === undefined) ? (
            <p className="m-4 rounded-md bg-gray-2 px-4 py-6 text-center text-sm text-body dark:bg-meta-4">Finding the vendor for each medicine…</p>
          ) : (
            <div className="p-4">
              <VendorSections
                lines={lines}
                vendors={vendors}
                vendorOf={(l) => l.vendorId ?? ''}
                estimateOf={estimateOf}
                cols={
                  <colgroup>
                    <col />
                    <col className="w-20" />
                    <col className="w-[200px]" />
                    <col className="w-32" />
                    <col className="w-24" />
                  </colgroup>
                }
                head={
                  <tr>
                    <th>Medicine</th>
                    <th className="text-right">In stock</th>
                    <th>Quantity</th>
                    <th className="text-right">Amount</th>
                    <th />
                  </tr>
                }
                row={(l) => {
                  const m = l.kind === 'stock' ? l.medicine : null;
                  const name = m ? m.name : l.kind === 'new' ? l.med.name : '';
                  const price = priceOf(choiceFor(opts, lineRef(l)), l.vendorId ?? '');
                  const est = estimateOf(l);
                  return (
                    <tr key={l.key}>
                      <td>
                        <span className="block truncate font-medium text-black dark:text-white">
                          {m ? `${label(m)} ${m.dosageForm ?? ''}` : `${label(l.kind === 'new' ? l.med : { name: '' })} ${l.kind === 'new' ? l.med.dosageForm : ''}`}
                        </span>
                        <span className="block truncate text-xs text-body">
                          {m ? `${m.company} · ${m.formula}` : l.kind === 'new' ? `${l.med.company} · ${l.med.formula}` : ''}
                          {!m && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New medicine</span>}
                        </span>
                      </td>
                      <td className={`text-right ${m?.isLowStock ? 'text-danger' : ''}`}>
                        {m ? m.availableQty : '—'}
                        {m && hasBox(m) && m.availableQty >= m.packSize! && (
                          <span className="block text-xs text-body">{packText(m.availableQty, m.packSize)}</span>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            className={`input min-w-0 py-1.5 ${qtyBad(l.qty) ? 'input-error' : ''}`}
                            value={l.qty}
                            aria-label={`Quantity of ${name}`}
                            onChange={(e) => setQty(l.key, e.target.value)}
                          />
                          {boxOf(l) ? (
                            <UnitToggle size="sm" value={l.unit} onChange={(u) => setUnit(l.key, u)} packSize={boxOf(l)} label={name} />
                          ) : (
                            <span className="w-[86px] shrink-0 text-xs text-body">units</span>
                          )}
                        </div>
                        {sizeOf(l) > 1 && !qtyBad(l.qty) && (
                          <span className="mt-0.5 block text-xs text-body">= {Number(l.qty) * sizeOf(l)} units</span>
                        )}
                      </td>
                      <td className="text-right">
                        <span className="block font-medium text-black dark:text-white">{est == null ? '—' : formatMoney(est)}</span>
                        <span className="block text-xs text-body">{price == null ? 'no price' : priceText(price, sizeOf(l))}</span>
                      </td>
                      <td>
                        <div className="flex items-center justify-end gap-2">
                          <MoveVendorMenu
                            value={l.vendorId ?? ''}
                            onChange={(v) => setVendor(l.key, v)}
                            choice={choiceFor(opts, lineRef(l))}
                            vendors={vendors}
                            size={sizeOf(l)}
                            label={name}
                          />
                          <button className="p-1 text-body hover:text-danger" aria-label="Remove" onClick={() => remove(l.key)}>
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }}
              />
              <p className="pt-3 text-right text-sm text-body">
                {lines.length} medicine(s) · <span className="font-semibold text-black dark:text-white">{units} units</span>
                {total > 0 && <> · about <span className="font-semibold text-black dark:text-white">{formatMoney(total)}</span></>}
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <div className="card p-5">
            <h3 className="card-title mb-3">Vendors</h3>
            {opts && vendors.length === 0 ? (
              <p className="rounded-md bg-warning/10 px-4 py-3 text-sm text-[#B45309]">
                No vendor accounts yet. Add one under Vendors.
              </p>
            ) : lines.length === 0 ? (
              <p className="text-sm text-body">
                Each medicine goes to its default vendor, else the one with the lowest price, else a vendor who supplies its
                company. Set prices and defaults under Vendor Medicines.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-body">
                  {groups.filter((g) => g.vendorId).length === 1 ? '1 order' : `${groups.filter((g) => g.vendorId).length} orders, one per vendor`}. Each medicine
                  went to its default vendor, else the lowest price.
                </p>
                {noVendor && <p className="text-xs text-danger">Choose a vendor for every medicine.</p>}
                {vendors.length > 1 && (
                  <div>
                    <label className="label">Send everything to one vendor</label>
                    <SelectMenu
                      aria-label="Send everything to one vendor"
                      value=""
                      onChange={(v) => v && setLines((ls) => ls.map((l) => ({ ...l, vendorId: v })))}
                      placeholder="Keep each medicine's vendor"
                      options={vendors.map((v) => ({ value: v.id, label: v.name }))}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="card p-5">
            <label className="label" htmlFor="order-note">Note for the vendor</label>
            <textarea id="order-note" className="input min-h-[90px]" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-2 text-xs text-body">
              The vendor accepts the order, then dispatches it with a bill. You mark it received here.
            </p>
          </div>
        </div>
      </div>
    </>
  );
};

export default NewVendorOrder;
