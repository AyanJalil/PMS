import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { TruckIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import { dispatchVendorOrder } from '../../services/purchaseRequests';
import { formatMoney } from '../../utils/common';
import type { VendorOrder } from '../../types';

// Vendor: dispatch an accepted order with the bill. Each line starts at the
// price the pharmacy paid last time; the vendor changes any that differ.

interface Props {
  isOpen: boolean;
  close: () => void;
  order: VendorOrder;
  onDone: (order: VendorOrder) => void;
}

const toNum = (s: string) => (s.trim() === '' ? NaN : Number(s));
const bad = (s: string) => !Number.isFinite(toNum(s)) || toNum(s) <= 0;
const round2 = (n: number) => Math.round(n * 100) / 100;

const DispatchBillDialog = ({ isOpen, close, order, onDone }: Props) => {
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setPrices(Object.fromEntries(order.items.map((l) => [l.medicineId, l.lastPrice ? String(l.lastPrice) : ''])));
  }, [isOpen, order]);

  const anyBad = order.items.some((l) => bad(prices[l.medicineId] ?? ''));
  const total = round2(
    order.items.reduce((s, l) => s + (bad(prices[l.medicineId] ?? '') ? 0 : round2(toNum(prices[l.medicineId]) * l.quantity)), 0),
  );

  const save = async () => {
    if (saving || anyBad) return;
    setSaving(true);
    const res = await dispatchVendorOrder(
      order.id,
      order.items.map((l) => ({ medicineId: l.medicineId, unitPrice: toNum(prices[l.medicineId]) })),
    );
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Dispatched');
    onDone(res.data);
    close();
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={`Dispatch ${order.requestNo}`}
      subtitle="Check your price for each medicine. The bill goes to the pharmacy with the order."
      size="xl"
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary min-w-[15rem] justify-center tabular-nums" onClick={save} disabled={saving || anyBad}>
            <TruckIcon className="h-4 w-4" />
            {saving ? 'Sending…' : `Dispatch · bill ${formatMoney(total)}`}
          </button>
        </>
      }
    >
      <div className="max-h-[55vh] overflow-y-auto">
        <table className="table-simple table-fixed">
          <colgroup>
            <col />
            <col className="w-20" />
            <col className="w-44" />
            <col className="w-36" />
          </colgroup>
          <thead>
            <tr>
              <th>Medicine</th>
              <th className="text-right">Qty</th>
              <th className="w-40">Price / unit</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((l) => {
              const v = prices[l.medicineId] ?? '';
              const p = toNum(v);
              const changed = !!l.lastPrice && Number.isFinite(p) && p !== l.lastPrice;
              return (
                <tr key={l.medicineId} className={changed ? 'bg-warning/5' : ''}>
                  <td>
                    <span className="font-medium text-black dark:text-white">
                      {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                    </span>
                    <span className="block text-xs text-body">
                      {l.company}
                      {l.newMedicine && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New item</span>}
                    </span>
                  </td>
                  <td className="text-right">{l.quantity}</td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className={`input py-1.5 ${v !== '' && bad(v) ? 'input-error' : ''}`}
                      value={v}
                      placeholder="Price"
                      aria-label={`Price of ${l.medicineName}`}
                      onChange={(e) => setPrices((r) => ({ ...r, [l.medicineId]: e.target.value }))}
                    />
                    {/* Always takes its line, so typing never moves the dialog. */}
                    <span className={`mt-0.5 block h-4 text-xs text-body ${changed ? '' : 'invisible'}`}>
                      last {formatMoney(l.lastPrice ?? 0)}
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-right font-medium tabular-nums text-black dark:text-white">
                    {bad(v) ? '—' : formatMoney(round2(p * l.quantity))}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="text-right font-semibold text-black dark:text-white">Bill total</td>
              <td className="whitespace-nowrap text-right text-lg font-bold tabular-nums text-black dark:text-white">{formatMoney(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className={`mt-3 h-4 text-xs text-danger ${anyBad ? '' : 'invisible'}`}>Enter a price above 0 for every medicine.</p>
    </Modal>
  );
};

export default DispatchBillDialog;
