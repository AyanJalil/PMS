import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { MagnifyingGlassIcon, PaperAirplaneIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import SelectMenu from '../../components/SelectMenu';
import SuggestInput from '../../components/SuggestInput';
import Loader from '../../common/Loader';
import { DOSAGE_FORMS } from '../../constants';
import { getMedicines } from '../../services/medicines';
import { createVendorOrder } from '../../services/purchaseRequests';
import { getUsers } from '../../services/users';
import type { DosageForm, ManagedUser, Medicine } from '../../types';

// Admin: an order made by hand, sent straight to a vendor. Medicines are picked
// from the inventory, and new ones (not in it yet) can be written in; those are
// added to the inventory, with a sale price, when the order is received.

type NewMed = { name: string; company: string; formula: string; strength: string; dosageForm: DosageForm | '' };
type Line =
  | { key: string; kind: 'stock'; medicine: Medicine; qty: string }
  | { key: string; kind: 'new'; med: NewMed; qty: string };

const EMPTY_NEW: NewMed = { name: '', company: '', formula: '', strength: '', dosageForm: '' };
const qtyBad = (s: string) => !/^\d+$/.test(s.trim()) || Number(s) < 1;
const keyOf = (name: string, company: string, strength: string) =>
  [name, company, strength].map((s) => s.trim().toLowerCase()).join('|');
const label = (m: { name: string; strength?: string }) => [m.name, m.strength].filter(Boolean).join(' ');
// Enough to bring it back above its minimum, else 10.
const suggestQty = (m: Medicine) => String(Math.max(10, m.minStock * 2 - m.availableQty));

const NewVendorOrder = () => {
  const navigate = useNavigate();
  const [meds, setMeds] = useState<Medicine[] | null>(null);
  const [vendors, setVendors] = useState<ManagedUser[] | null>(null);
  const [vendorId, setVendorId] = useState('');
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
    getUsers({ role: 'vendor' }).then((res) => {
      const list = res.success ? res.data.filter((u) => u.isActive) : [];
      setVendors(list);
      if (list.length === 1) setVendorId(list[0].id);
    });
  }, []);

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

  const addStock = (m: Medicine) => {
    setLines((ls) => [...ls, { key: m.id, kind: 'stock', medicine: m, qty: suggestQty(m) }]);
    setSearch('');
    setActive(0);
    searchRef.current?.focus();
  };

  // A new medicine must not already be in the inventory or on this order.
  const newProblem = (n: NewMed) => {
    if (!n.name.trim() || !n.company.trim() || !n.formula.trim()) return 'Name, company and formula are needed';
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
    setLines((ls) => [...ls, { key: `new-${crypto.randomUUID()}`, kind: 'new', med, qty: '10' }]);
    setAdding(null);
  };

  const setQty = (key: string, qty: string) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, qty } : l)));
  const remove = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));
  const anyBad = lines.some((l) => qtyBad(l.qty));
  const units = lines.reduce((n, l) => n + (qtyBad(l.qty) ? 0 : Number(l.qty)), 0);
  const vendor = vendors?.find((v) => v.id === vendorId);

  const send = async () => {
    if (saving || anyBad || !vendorId || lines.length === 0) return;
    setSaving(true);
    const res = await createVendorOrder({
      vendorId,
      note: note.trim(),
      clientRequestId: requestId.current,
      items: lines.map((l) =>
        l.kind === 'stock'
          ? { medicineId: l.medicine.id, quantity: Number(l.qty) }
          : { newMedicine: { ...l.med, dosageForm: l.med.dosageForm || undefined }, quantity: Number(l.qty) },
      ),
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Sent');
    navigate(`/purchase-requests/${res.data.id}`, { replace: true });
  };

  if (!meds || !vendors) return <Loader fullScreen={false} />;

  const setNew = (k: keyof NewMed, v: string) => setAdding((a) => (a ? { ...a, [k]: v } : a));
  const problem = adding ? newProblem(adding) : '';

  return (
    <>
      <Breadcrumb
        back={{ to: '/purchase-requests', label: 'Purchase Requests' }}
        pageName="New vendor order"
        subtitle="Pick medicines from the inventory or add new ones, then send the order straight to a vendor"
        actions={
          <button className="btn-primary" onClick={send} disabled={saving || anyBad || !vendorId || lines.length === 0}>
            <PaperAirplaneIcon className="h-4 w-4" />
            {saving ? 'Sending…' : vendor ? `Send to ${vendor.name}` : 'Send to vendor'}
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
          ) : (
            <div className="p-2">
              <table className="table-simple">
                <thead>
                  <tr>
                    <th>Medicine</th>
                    <th>Formula</th>
                    <th className="text-right">In stock</th>
                    <th className="w-32">Quantity</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => {
                    const m = l.kind === 'stock' ? l.medicine : null;
                    return (
                      <tr key={l.key}>
                        <td>
                          <span className="font-medium text-black dark:text-white">
                            {m ? `${label(m)} ${m.dosageForm ?? ''}` : `${label(l.kind === 'new' ? l.med : { name: '' })} ${l.kind === 'new' ? l.med.dosageForm : ''}`}
                          </span>
                          <span className="block text-xs text-body">
                            {m ? m.company : l.kind === 'new' ? l.med.company : ''}
                            {!m && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New medicine</span>}
                          </span>
                        </td>
                        <td className="text-body">{m ? m.formula : l.kind === 'new' ? l.med.formula : ''}</td>
                        <td className={`text-right ${m?.isLowStock ? 'text-danger' : ''}`}>{m ? m.availableQty : '—'}</td>
                        <td>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            className={`input py-1.5 ${qtyBad(l.qty) ? 'input-error' : ''}`}
                            value={l.qty}
                            aria-label={`Quantity of ${m ? m.name : l.kind === 'new' ? l.med.name : ''}`}
                            onChange={(e) => setQty(l.key, e.target.value)}
                          />
                        </td>
                        <td>
                          <button className="text-body hover:text-danger" aria-label="Remove" onClick={() => remove(l.key)}>
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="px-2 py-3 text-right text-sm text-body">
                {lines.length} medicine(s) · <span className="font-semibold text-black dark:text-white">{units} units</span>
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6">
          <div className="card p-5">
            <h3 className="card-title mb-3">Vendor</h3>
            {vendors.length === 0 ? (
              <p className="rounded-md bg-warning/10 px-4 py-3 text-sm text-[#B45309]">
                No vendor accounts yet. Add one in User Management with the role “Vendor”.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {vendors.map((v) => (
                  <label
                    key={v.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${vendorId === v.id ? 'border-primary bg-primary-light/40' : 'border-stroke dark:border-strokedark'}`}
                  >
                    <input type="radio" name="vendor" className="accent-primary" checked={vendorId === v.id} onChange={() => setVendorId(v.id)} />
                    <span>
                      <span className="block font-medium text-black dark:text-white">{v.name}</span>
                      <span className="block text-xs text-body">{v.email}</span>
                    </span>
                  </label>
                ))}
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
