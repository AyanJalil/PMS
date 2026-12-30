import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { CheckCircleIcon } from '@heroicons/react/24/outline';
import Modal from './Dialog/Modal';
import { getMedicines } from '../services/medicines';
import { receivePurchaseRequest } from '../services/purchaseRequests';
import { formatMoney } from '../utils/common';
import type { Medicine, PurchaseRequest } from '../types';

// "Mark as received" on a vendor order: the vendor's bill prices become each
// medicine's purchase cost; where a cost changed the admin must set a new sale
// price (the others may change too); a new medicine on the order is added to
// the inventory and needs its sale price; and ticks
// whether the bill is paid (left empty, the payment stays pending).

interface Props {
  isOpen: boolean;
  close: () => void;
  pr: PurchaseRequest;
  onDone: (pr: PurchaseRequest) => void;
}

const toNum = (s: string) => (s.trim() === '' ? NaN : Number(s));
const bad = (s: string) => !Number.isFinite(toNum(s)) || toNum(s) < 0;

const ReceiveRequestDialog = ({ isOpen, close, pr, onDone }: Props) => {
  const [meds, setMeds] = useState<Map<string, Medicine> | null>(null);
  const [sale, setSale] = useState<Record<string, string>>({});
  const [updateStock, setUpdateStock] = useState(true);
  const [paid, setPaid] = useState(false);
  const [saving, setSaving] = useState(false);
  const bill = pr.bill;

  useEffect(() => {
    if (!isOpen) return;
    setUpdateStock(true);
    setPaid(false);
    getMedicines().then((res) => {
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      const map = new Map(res.data.map((m) => [m.id, m]));
      setMeds(map);
      const init: Record<string, string> = {};
      for (const l of pr.items) {
        const m = map.get(l.medicineId);
        if (m) init[l.medicineId] = String(m.salePrice);
        else if (l.newMedicine) init[l.medicineId] = '';
      }
      setSale(init);
    });
  }, [isOpen, pr]);

  const priceOf = useMemo(() => new Map((bill?.items ?? []).map((l) => [l.medicineId, l.unitPrice])), [bill]);
  const saleChanges = useMemo(() => {
    if (!meds) return [];
    return pr.items
      .filter((l) => {
        const m = meds.get(l.medicineId);
        const v = sale[l.medicineId];
        if (!m) return !!l.newMedicine && v !== undefined && !bad(v) && toNum(v) > 0;
        return v !== undefined && !bad(v) && toNum(v) !== m.salePrice;
      })
      .map((l) => ({ medicineId: l.medicineId, salePrice: toNum(sale[l.medicineId]) }));
  }, [meds, sale, pr.items]);
  // A new medicine has no price yet: that counts as missing, not as a mistake.
  const isFresh = (id: string) => !!meds && !meds.get(id) && pr.items.some((l) => l.medicineId === id && l.newMedicine);
  const anyBad = Object.entries(sale).some(([id, v]) => !(isFresh(id) && v.trim() === '') && bad(v));
  // Cost changed on the bill but the sale price is still the old one, or a
  // new medicine without a sale price.
  const needsSale = (id: string) => {
    const m = meds?.get(id);
    const cost = priceOf.get(id);
    const v = sale[id];
    if (!m) return isFresh(id) && (v === undefined || bad(v) || toNum(v) <= 0);
    return cost !== undefined && cost !== m.purchaseCost && (v === undefined || bad(v) || toNum(v) === m.salePrice);
  };
  const missingSale = pr.items.filter((l) => needsSale(l.medicineId)).length;
  const costChanges = !meds
    ? 0
    : pr.items.filter((l) => {
        const m = meds.get(l.medicineId);
        return m && priceOf.has(l.medicineId) && priceOf.get(l.medicineId) !== m.purchaseCost;
      }).length;

  const save = async () => {
    if (saving || anyBad || missingSale || !bill) return;
    setSaving(true);
    const res = await receivePurchaseRequest(pr.id, {
      prices: saleChanges,
      updateStock: updateStock && costChanges > 0,
      paid,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Marked received');
    onDone(res.data);
    close();
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={`Receive ${pr.requestNo}`}
      subtitle={`${pr.vendor ? `From ${pr.vendor.name} · ` : ''}The bill's prices become the purchase cost in the inventory.`}
      size="xl"
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving || anyBad || missingSale > 0 || !meds || !bill}>
            <CheckCircleIcon className="h-4 w-4" />
            {saving ? 'Saving…' : paid ? 'Mark received · paid' : 'Mark received · payment pending'}
          </button>
        </>
      }
    >
      {!bill ? (
        <p className="text-sm text-danger">The vendor has not sent a bill for this order yet.</p>
      ) : !meds ? (
        <p className="text-sm text-body">Loading prices…</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="max-h-[45vh] overflow-y-auto">
            <table className="table-simple table-fixed">
              <colgroup>
                <col />
                <col className="w-16" />
                <col className="w-36" />
                <col className="w-32" />
                <col className="w-48" />
                <col className="w-20" />
              </colgroup>
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Bill price</th>
                  <th className="text-right">Amount</th>
                  <th className="w-36">Sale price</th>
                  <th className="text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {pr.items.map((l) => {
                  const m = meds.get(l.medicineId);
                  const v = sale[l.medicineId];
                  const cost = priceOf.get(l.medicineId);
                  if (v === undefined || cost === undefined || (!m && !l.newMedicine)) return null;
                  const s = toNum(v);
                  const margin = s > 0 ? ((s - cost) / s) * 100 : null;
                  const changed = !m || cost !== m.purchaseCost || s !== m.salePrice;
                  const need = needsSale(l.medicineId);
                  return (
                    <tr key={l.medicineId} className={need ? 'bg-danger/5' : changed ? 'bg-warning/5' : ''}>
                      <td>
                        <span className="font-medium text-black dark:text-white">
                          {[l.medicineName, l.strength].filter(Boolean).join(' ')}
                        </span>
                        <span className="block text-xs text-body">
                          {l.company} · {m ? `${m.availableQty} in stock` : <span className="font-medium text-meta-5">New: added to the inventory</span>}
                        </span>
                      </td>
                      <td className="text-right">{l.quantity}</td>
                      <td className="text-right">
                        <span className="font-medium text-black dark:text-white">{formatMoney(cost)}</span>
                        <span className={`block h-4 text-xs text-body ${m && cost !== m.purchaseCost ? '' : 'invisible'}`}>
                          cost was {formatMoney(m?.purchaseCost ?? 0)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap text-right tabular-nums">{formatMoney(cost * l.quantity)}</td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className={`input py-1.5 ${(v !== '' && bad(v)) || need ? 'input-error' : ''}`}
                          value={v}
                          placeholder={m ? undefined : 'Sale price'}
                          aria-label={`Sale price of ${l.medicineName}`}
                          onChange={(e) => setSale((r) => ({ ...r, [l.medicineId]: e.target.value }))}
                        />
                        {/* Always takes its line, so typing never moves the dialog. */}
                        <span className={`mt-0.5 block h-4 truncate text-xs ${need ? 'text-danger' : 'text-body'} ${need || (m && s !== m.salePrice) ? '' : 'invisible'}`}>
                          {!m ? 'Sale price needed' : need ? `Set new · now ${formatMoney(m.salePrice)}` : `was ${formatMoney(m.salePrice)}`}
                        </span>
                      </td>
                      <td className={`text-right tabular-nums ${margin !== null && margin < 0 ? 'text-danger' : ''}`}>
                        {margin === null ? '—' : `${margin.toFixed(1)}%`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="text-right font-semibold text-black dark:text-white">Bill total</td>
                  <td className="text-right font-bold text-black dark:text-white">{formatMoney(bill.total)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>

          <label className={`flex items-start gap-3 rounded-lg border border-stroke p-3 dark:border-strokedark ${costChanges ? 'cursor-pointer' : 'opacity-60'}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={updateStock && costChanges > 0}
              disabled={!costChanges}
              onChange={(e) => setUpdateStock(e.target.checked)}
            />
            <span>
              <span className="block font-medium text-black dark:text-white">
                Give stock already in the inventory the new purchase cost
              </span>
              <span className="block text-xs text-body">
                {costChanges
                  ? `${costChanges} medicine(s) cost differently on this bill. Otherwise older batches keep the cost they were bought at.`
                  : 'Every bill price is the same as the current purchase cost.'}
              </span>
            </span>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${paid ? 'border-success bg-success/5' : 'border-warning bg-warning/5'}`}
          >
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={paid}
              onChange={(e) => setPaid(e.target.checked)}
            />
            <span>
              <span className="block font-medium text-black dark:text-white">
                Bill paid · {formatMoney(bill.total)}
              </span>
              <span className="block text-xs text-body">
                {paid
                  ? 'The vendor is paid now.'
                  : 'Left empty, the payment stays pending: mark it paid later from this request.'}
              </span>
            </span>
          </label>

          <p className={`h-4 text-xs font-medium text-danger ${missingSale ? '' : 'invisible'}`}>
            Set a sale price for {missingSale} medicine(s): new ones, and those whose cost changed on the bill.
          </p>

          <p className="text-xs text-body">
            Stock is not added here: enter the delivery with “Receive stock” on each medicine (batch and expiry).
          </p>
        </div>
      )}
    </Modal>
  );
};

export default ReceiveRequestDialog;
