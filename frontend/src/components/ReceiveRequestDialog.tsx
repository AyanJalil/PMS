import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { ArchiveBoxArrowDownIcon, CheckCircleIcon } from '@heroicons/react/24/outline';
import Modal from './Dialog/Modal';
import { getMedicines } from '../services/medicines';
import { addRequestStock, receivePurchaseRequest } from '../services/purchaseRequests';
import { formatMoney, todayISO } from '../utils/common';
import type { Medicine, PurchaseRequest } from '../types';

// "Mark as received" on a vendor order: the vendor's bill prices become each
// medicine's purchase cost; where a cost changed the admin must set a new sale
// price (the others may change too); a new medicine on the order is added to
// the inventory and needs its sale price; every line goes into the stock as a
// batch (quantity, batch no. and expiry date); and ticks whether the bill is
// paid (left empty, the payment stays pending).
// mode "stock": only the stock part, for an order received before receiving
// added stock.

interface Props {
  isOpen: boolean;
  close: () => void;
  pr: PurchaseRequest;
  onDone: (pr: PurchaseRequest) => void;
  mode?: 'receive' | 'stock';
}

type StockLine = { qty: string; batch: string; expiry: string };

const toNum = (s: string) => (s.trim() === '' ? NaN : Number(s));
const bad = (s: string) => !Number.isFinite(toNum(s)) || toNum(s) < 0;

const ReceiveRequestDialog = ({ isOpen, close, pr, onDone, mode = 'receive' }: Props) => {
  const stockOnly = mode === 'stock';
  const [meds, setMeds] = useState<Map<string, Medicine> | null>(null);
  const [sale, setSale] = useState<Record<string, string>>({});
  const [updateStock, setUpdateStock] = useState(true);
  const [paid, setPaid] = useState(false);
  const [stock, setStock] = useState<Record<string, StockLine>>({});
  const [allExpiry, setAllExpiry] = useState('');
  const [saving, setSaving] = useState(false);
  const bill = pr.bill;

  useEffect(() => {
    if (!isOpen) return;
    setUpdateStock(true);
    setPaid(false);
    setAllExpiry('');
    setStock(Object.fromEntries((pr.bill?.items ?? []).map((l) => [l.medicineId, { qty: String(l.quantity), batch: '', expiry: '' }])));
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

  // Stock: a whole quantity (0 leaves the line out) and, when above 0, an
  // expiry date that has not passed.
  const today = todayISO();
  const stockErr = (id: string): string => {
    const x = stock[id];
    if (!x) return '';
    const q = Number(x.qty);
    if (x.qty.trim() === '' || !Number.isInteger(q) || q < 0) return 'Whole number';
    if (q === 0) return '';
    if (!x.expiry) return 'Expiry needed';
    if (x.expiry < today) return 'Already expired';
    return '';
  };
  const stockLines = (bill?.items ?? []).filter((l) => Number(stock[l.medicineId]?.qty) > 0);
  const stockBad = (bill?.items ?? []).filter((l) => stockErr(l.medicineId)).length;
  const noStock = stockLines.length === 0;
  const setLine = (id: string, patch: Partial<StockLine>) => setStock((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
  const applyAll = (v: string) => {
    setAllExpiry(v);
    if (v) setStock((r) => Object.fromEntries(Object.entries(r).map(([id, x]) => [id, { ...x, expiry: v }])));
  };
  const stockBody = stockLines.map((l) => {
    const x = stock[l.medicineId];
    return { medicineId: l.medicineId, quantity: Number(x.qty), expiryDate: x.expiry, ...(x.batch.trim() ? { batchNo: x.batch.trim() } : {}) };
  });
  const blocked = saving || !bill || stockBad > 0 || noStock || (!stockOnly && (anyBad || missingSale > 0 || !meds));

  const save = async () => {
    if (blocked || !bill) return;
    setSaving(true);
    const res = stockOnly
      ? await addRequestStock(pr.id, stockBody)
      : await receivePurchaseRequest(pr.id, {
          prices: saleChanges,
          updateStock: updateStock && costChanges > 0,
          paid,
          stock: stockBody,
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
      title={stockOnly ? `Add ${pr.requestNo} to stock` : `Receive ${pr.requestNo}`}
      subtitle={
        stockOnly
          ? 'Each medicine goes into the stock as a batch at the bill price.'
          : `${pr.vendor ? `From ${pr.vendor.name} · ` : ''}The bill's prices become the purchase cost, and the medicines go into the stock.`
      }
      size="xl"
      scrollBody
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={blocked}>
            {stockOnly ? <ArchiveBoxArrowDownIcon className="h-4 w-4" /> : <CheckCircleIcon className="h-4 w-4" />}
            {saving
              ? 'Saving…'
              : stockOnly
                ? `Add ${stockLines.length} medicine(s) to stock`
                : paid
                  ? 'Mark received · paid'
                  : 'Mark received · payment pending'}
          </button>
        </>
      }
    >
      {!bill ? (
        <p className="text-sm text-danger">The vendor has not sent a bill for this order yet.</p>
      ) : !meds && !stockOnly ? (
        <p className="text-sm text-body">Loading prices…</p>
      ) : (
        <div className="flex flex-col gap-4">
          {!stockOnly && meds && (
          <div>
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
          )}

          {/* Stock to add: one batch per bill line. */}
          <div>
            <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h4 className="font-semibold text-black dark:text-white">Stock to add</h4>
                <p className="text-xs text-body">
                  Batch no. left empty becomes {pr.requestNo}. Set a quantity to 0 for a medicine that did not come.
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-body">
                Same expiry for all
                <input
                  type="date"
                  min={today}
                  className="input w-40 py-1.5"
                  value={allExpiry}
                  aria-label="Expiry date for every medicine"
                  onChange={(e) => applyAll(e.target.value)}
                />
              </label>
            </div>
            <div>
              <table className="table-simple table-fixed">
                <colgroup>
                  <col />
                  <col className="w-28" />
                  <col className="w-40" />
                  <col className="w-44" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Medicine</th>
                    <th>Qty received</th>
                    <th>Batch no.</th>
                    <th>Expiry date</th>
                  </tr>
                </thead>
                <tbody>
                  {bill.items.map((l) => {
                    const x = stock[l.medicineId];
                    if (!x) return null;
                    const err = stockErr(l.medicineId);
                    const q = Number(x.qty);
                    const off = Number.isInteger(q) && q === 0;
                    return (
                      <tr key={l.medicineId} className={err ? 'bg-danger/5' : off ? 'opacity-60' : ''}>
                        <td>
                          <span className="font-medium text-black dark:text-white">{l.medicineName}</span>
                          <span className="block text-xs text-body">
                            Ordered {l.quantity} · {formatMoney(l.unitPrice)} each
                          </span>
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            className={`input py-1.5 ${err === 'Whole number' ? 'input-error' : ''}`}
                            value={x.qty}
                            aria-label={`Quantity received of ${l.medicineName}`}
                            onChange={(e) => setLine(l.medicineId, { qty: e.target.value })}
                          />
                          <span className="mt-0.5 block h-4" />
                        </td>
                        <td>
                          <input
                            className="input py-1.5"
                            maxLength={40}
                            value={x.batch}
                            disabled={off}
                            placeholder={pr.requestNo}
                            aria-label={`Batch number of ${l.medicineName}`}
                            onChange={(e) => setLine(l.medicineId, { batch: e.target.value })}
                          />
                          <span className="mt-0.5 block h-4" />
                        </td>
                        <td>
                          <input
                            type="date"
                            min={today}
                            className={`input py-1.5 ${err && err !== 'Whole number' ? 'input-error' : ''}`}
                            value={x.expiry}
                            disabled={off}
                            aria-label={`Expiry date of ${l.medicineName}`}
                            onChange={(e) => setLine(l.medicineId, { expiry: e.target.value })}
                          />
                          {/* Always takes its line, so typing never moves the dialog. */}
                          <span className={`mt-0.5 block h-4 truncate text-xs text-danger ${err ? '' : 'invisible'}`}>
                            {err || '·'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {!stockOnly && (
          <>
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

          </>
          )}

          <p className={`h-4 text-xs font-medium text-danger ${missingSale || stockBad || noStock ? '' : 'invisible'}`}>
            {!stockOnly && missingSale
              ? `Set a sale price for ${missingSale} medicine(s): new ones, and those whose cost changed on the bill.`
              : stockBad
                ? `Fix the stock of ${stockBad} medicine(s): each needs a whole quantity and an expiry date that has not passed.`
                : noStock
                  ? 'Every quantity is 0: nothing to add to the stock.'
                  : '·'}
          </p>
        </div>
      )}
    </Modal>
  );
};

export default ReceiveRequestDialog;
