import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { TrashIcon } from '@heroicons/react/24/outline';
import Modal from './Dialog/Modal';
import MedicineSearch from './MedicineSearch';
import { createPurchaseRequest, createSplitRequests } from '../services/purchaseRequests';
import { getVendorOptions } from '../services/vendors';
import { MoveVendorMenu, VendorSections, groupByVendor, priceOf, priceText } from './VendorPicker';
import UnitToggle, { type QtyUnit } from './UnitToggle';
import { formatDate, formatMoney, hasBox, newRequestId } from '../utils/common';
import type { Medicine, VendorOptions } from '../types';

export type PurchaseRequestDraftLine = {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  soldQty: number;
  stock?: number;
  packSize?: number; // units per box: can be ordered by the box
};

interface PurchaseRequestDialogProps {
  isOpen: boolean;
  close: () => void;
  doctor: { id: string; name: string };
  // Doctors do not see stock levels. The admin (showStock) also picks each
  // medicine's vendor: one request is made per vendor.
  showStock?: boolean;
  period: { from: string; to: string };
  lines: PurchaseRequestDraftLine[];
}

// vendorId: undefined until the suggestion arrives; '' = no vendor yet.
type Row = PurchaseRequestDraftLine & { qty: string; unit: QtyUnit; vendorId?: string };
const sizeOf = (r: Row) => (r.unit === 'box' && hasBox(r) ? r.packSize! : 1);

// Review the medicines (quantity starts at what was sold) and save the request.
const PurchaseRequestDialog = ({ isOpen, close, doctor, period, lines, showStock = true }: PurchaseRequestDialogProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(newRequestId());
  const [opts, setOpts] = useState<VendorOptions | null>(null);
  const pickVendors = showStock;
  const idsKey = rows.map((r) => r.medicineId).sort().join(',');

  // Each medicine's vendors, and the one suggested (default, else lowest price).
  useEffect(() => {
    if (!isOpen || !pickVendors || !idsKey) return;
    getVendorOptions(idsKey.split(',')).then((res) => {
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setOpts(res.data);
      setRows((rs) => rs.map((r) => (r.vendorId === undefined ? { ...r, vendorId: res.data.medicines[r.medicineId]?.chosen.vendorId ?? '' } : r)));
    });
  }, [isOpen, pickVendors, idsKey]);

  useEffect(() => {
    if (!isOpen) return;
    // Quantities start at what was sold, in units; switching to boxes rounds up.
    setRows(lines.map((l) => ({ ...l, qty: String(l.soldQty || 1), unit: 'unit' })));
    setNote('');
    setOpts(null);
    requestId.current = newRequestId();
  }, [isOpen, lines]);

  const bad = (r: Row) => !Number.isInteger(Number(r.qty)) || Number(r.qty) <= 0;
  const invalid = rows.length === 0 || rows.some(bad) || (pickVendors && rows.some((r) => r.vendorId === undefined));
  const groups = pickVendors && opts
    ? groupByVendor(
        rows.map((r) => {
          const p = priceOf(opts.medicines[r.medicineId] ?? null, r.vendorId ?? '');
          return { vendorId: r.vendorId ?? '', estimate: p == null || bad(r) ? null : p * sizeOf(r) * Number(r.qty) };
        }),
        opts.vendors,
      )
    : [];

  const add = (m: Medicine) =>
    setRows((rs) => [
      ...rs,
      {
        medicineId: m.id,
        medicineName: m.name,
        company: m.company,
        formula: m.formula,
        strength: m.strength,
        soldQty: 0,
        stock: m.availableQty,
        packSize: m.packSize,
        ...(hasBox(m)
          ? { qty: String(Math.max(1, Math.ceil(m.minStock / m.packSize!))), unit: 'box' as QtyUnit }
          : { qty: String(Math.max(m.minStock, 1)), unit: 'unit' as QtyUnit }),
      },
    ]);

  const save = async () => {
    if (invalid || saving) return;
    setSaving(true);
    if (pickVendors) {
      const res = await createSplitRequests({
        doctorId: doctor.id,
        from: period.from,
        to: period.to,
        items: rows.map((r) => ({
          medicineId: r.medicineId,
          quantity: Number(r.qty),
          soldQty: r.soldQty,
          unit: sizeOf(r) > 1 ? 'box' : 'unit',
          ...(r.vendorId ? { vendorId: r.vendorId } : {}),
        })),
        note: note.trim(),
        clientRequestId: requestId.current,
      });
      setSaving(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      toast.success(res.message ?? 'Purchase requests created');
      close();
      if (res.data.length === 1)
        navigate(`/purchase-requests/${res.data[0].id}`, { state: { from: { to: location.pathname, label: doctor.name } } });
      else navigate('/purchase-requests');
      return;
    }
    const res = await createPurchaseRequest({
      doctorId: doctor.id,
      from: period.from,
      to: period.to,
      items: rows.map((r) => ({
        medicineId: r.medicineId,
        quantity: Number(r.qty),
        soldQty: r.soldQty,
        unit: sizeOf(r) > 1 ? 'box' : 'unit',
      })),
      note: note.trim(),
      clientRequestId: requestId.current,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(`Purchase request ${res.data.requestNo} created`);
    close();
    navigate(`/purchase-requests/${res.data.id}`, { state: { from: { to: location.pathname, label: doctor.name } } });
  };

  const priceFor = (r: Row) => (pickVendors ? priceOf(opts?.medicines[r.medicineId] ?? null, r.vendorId ?? '') : null);
  const estimateOf = (r: Row) => {
    const p = priceFor(r);
    return p == null || bad(r) ? null : p * sizeOf(r) * Number(r.qty);
  };
  const setRow = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((x) => (x.medicineId === id ? { ...x, ...patch } : x)));

  const colgroup = (
    <colgroup>
      <col />
      {showStock && <col className="w-20" />}
      <col className="w-[220px]" />
      {pickVendors && <col className="w-36" />}
      <col className={pickVendors ? 'w-24' : 'w-14'} />
    </colgroup>
  );
  const headRow = (
    <tr>
      <th>Medicine</th>
      {showStock && <th className="text-right">In stock</th>}
      <th>Buy</th>
      {pickVendors && <th className="text-right">Amount</th>}
      <th></th>
    </tr>
  );
  const rowView = (r: Row) => {
    const price = priceFor(r);
    const est = estimateOf(r);
    return (
      <tr key={r.medicineId}>
        <td>
          <span className="block truncate font-medium text-black dark:text-white">{[r.medicineName, r.strength].filter(Boolean).join(' ')}</span>
          <span className="block truncate text-xs text-body">{r.company} · {r.formula}</span>
        </td>
        {showStock && <td className="text-right">{r.stock ?? '—'}</td>}
        <td>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              className={`input min-w-0 py-1.5 ${bad(r) ? 'input-error' : ''}`}
              value={r.qty}
              aria-label={`Quantity to buy of ${r.medicineName}`}
              onChange={(e) => setRow(r.medicineId, { qty: e.target.value })}
            />
            {hasBox(r) ? (
              <UnitToggle
                size="sm"
                value={r.unit}
                packSize={r.packSize!}
                label={r.medicineName}
                onChange={(u) =>
                  setRows((rs) =>
                    rs.map((x) => {
                      if (x.medicineId !== r.medicineId || x.unit === u) return x;
                      // Keep about the same amount: units <-> boxes (rounded up).
                      const n = Number(x.qty);
                      const ok = Number.isInteger(n) && n > 0;
                      const qty = !ok ? x.qty : u === 'box' ? String(Math.max(1, Math.ceil(n / x.packSize!))) : String(n * x.packSize!);
                      return { ...x, unit: u, qty };
                    }),
                  )
                }
              />
            ) : (
              <span className="w-[86px] shrink-0 text-xs text-body">units</span>
            )}
          </div>
        </td>
        {pickVendors && (
          <td className="text-right">
            <span className="block font-medium text-black dark:text-white">{est == null ? '—' : formatMoney(est)}</span>
            <span className="block text-xs text-body">{price == null ? 'no price' : priceText(price, sizeOf(r))}</span>
          </td>
        )}
        <td>
          <div className="flex items-center justify-end gap-2">
            {pickVendors && opts && (
              <MoveVendorMenu
                value={r.vendorId ?? ''}
                onChange={(v) => setRow(r.medicineId, { vendorId: v })}
                choice={opts.medicines[r.medicineId] ?? null}
                vendors={opts.vendors}
                size={sizeOf(r)}
                label={r.medicineName}
                allowNone
              />
            )}
            <button
              className="p-1 text-danger"
              aria-label={`Remove ${r.medicineName}`}
              onClick={() => setRows((rs) => rs.filter((x) => x.medicineId !== r.medicineId))}
            >
              <TrashIcon className="h-5 w-5" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title="New purchase request"
      subtitle={`${doctor.name} · sales ${formatDate(period.from)} – ${formatDate(period.to)}. Quantities start at what was sold; change them as needed.`}
      size="xl"
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={invalid || saving}>
            {saving
              ? 'Saving…'
              : pickVendors && groups.length > 1
                ? `Create ${groups.length} purchase requests`
                : `Create purchase request (${rows.length})`}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <MedicineSearch
          onSelect={add}
          selectedIds={rows.map((r) => r.medicineId)}
          placeholder="Add another medicine…"
          allowUnavailable
        />
        {rows.length === 0 ? (
          <p className="rounded-md bg-gray-2 px-4 py-6 text-center text-sm text-body dark:bg-meta-4">Add the medicines to buy.</p>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto pr-1">
            {pickVendors && (!opts || rows.some((r) => r.vendorId === undefined)) ? (
              <p className="rounded-md bg-gray-2 px-4 py-6 text-center text-sm text-body dark:bg-meta-4">Finding the vendor for each medicine…</p>
            ) : pickVendors && opts ? (
              <VendorSections
                pending
                lines={rows}
                vendors={opts.vendors}
                vendorOf={(r) => r.vendorId ?? ''}
                estimateOf={(r) => estimateOf(r)}
                cols={colgroup}
                head={headRow}
                row={rowView}
              />
            ) : (
              <table className="table-simple table-fixed">
                {colgroup}
                <thead>{headRow}</thead>
                <tbody>{rows.map(rowView)}</tbody>
              </table>
            )}
          </div>
        )}
        <div>
          <label className="label">Note (optional)</label>
          <input className="input" value={note} placeholder="e.g. supplier, delivery date" onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-xs text-body">
          {showStock
            ? 'A purchase request does not change stock. When the medicines arrive, use “Receive stock” on each medicine to enter batch and expiry.'
            : 'The pharmacy will see your request and order the medicines. You can follow its status under Purchase Requests.'}
        </p>
      </div>
    </Modal>
  );
};

export default PurchaseRequestDialog;
