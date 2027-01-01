import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { ArrowUturnLeftIcon, NoSymbolIcon, TruckIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import { dispatchVendorOrder } from '../../services/purchaseRequests';
import { byBox, formatMoney, orderUnits } from '../../utils/common';
import type { VendorOrder } from '../../types';

// Vendor: dispatch an accepted order with the bill. Each line starts at the
// price the pharmacy paid last time; the vendor changes any that differ, and
// rejects a medicine they cannot supply (with a reason, if they like).

interface Props {
  isOpen: boolean;
  close: () => void;
  order: VendorOrder;
  onDone: (order: VendorOrder) => void;
}

const toNum = (s: string) => (s.trim() === '' ? NaN : Number(s));
const bad = (s: string) => !Number.isFinite(toNum(s)) || toNum(s) <= 0;
const round2 = (n: number) => Math.round(n * 100) / 100;
const MAX_REASON = 120;

const DispatchBillDialog = ({ isOpen, close, order, onDone }: Props) => {
  const [prices, setPrices] = useState<Record<string, string>>({});
  // Rejected lines and their reasons (may be empty).
  const [rejected, setRejected] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setPrices(Object.fromEntries(order.items.map((l) => [l.medicineId, l.lastPrice ? String(l.lastPrice) : ''])));
    setRejected({});
  }, [isOpen, order]);

  const isRejected = (id: string) => rejected[id] !== undefined;
  const kept = order.items.filter((l) => !isRejected(l.medicineId));
  const rejectedCount = order.items.length - kept.length;
  const anyBad = kept.some((l) => bad(prices[l.medicineId] ?? ''));
  const noneKept = kept.length === 0;
  const total = round2(
    kept.reduce((s, l) => s + (bad(prices[l.medicineId] ?? '') ? 0 : round2(toNum(prices[l.medicineId]) * l.quantity)), 0),
  );
  const toggle = (id: string) =>
    setRejected((r) => {
      if (r[id] === undefined) return { ...r, [id]: '' };
      const { [id]: _drop, ...rest } = r;
      return rest;
    });

  const save = async () => {
    if (saving || anyBad || noneKept) return;
    setSaving(true);
    const res = await dispatchVendorOrder(
      order.id,
      order.items.map((l) =>
        isRejected(l.medicineId)
          ? { medicineId: l.medicineId, rejected: true as const, reason: rejected[l.medicineId].trim() }
          : { medicineId: l.medicineId, unitPrice: toNum(prices[l.medicineId]) },
      ),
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
      subtitle="The pharmacy's old bill prices are filled in. Change any price that is different, and reject a medicine you cannot supply: your bill goes back as the new bill."
      size="xl"
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary min-w-[15rem] justify-center tabular-nums" onClick={save} disabled={saving || anyBad || noneKept}>
            <TruckIcon className="h-4 w-4" />
            {saving ? 'Sending…' : `Dispatch · bill ${formatMoney(total)}${rejectedCount ? ` · ${rejectedCount} rejected` : ''}`}
          </button>
        </>
      }
    >
      <div className="max-h-[55vh] overflow-y-auto">
        <table className="table-simple table-fixed">
          <colgroup>
            <col />
            <col className="w-24" />
            <col className="w-52" />
            <col className="w-32" />
            <col className="w-28" />
          </colgroup>
          <thead>
            <tr>
              <th>Medicine</th>
              <th className="text-right">Qty</th>
              <th className="w-40">Price <span className="font-normal normal-case">(per unit or box)</span></th>
              <th className="text-right">Amount</th>
              <th><span className="sr-only">Reject</span></th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((l) => {
              const v = prices[l.medicineId] ?? '';
              const p = toNum(v);
              const changed = !!l.lastPrice && Number.isFinite(p) && p !== l.lastPrice;
              const off = isRejected(l.medicineId);
              return (
                <tr key={l.medicineId} className={off ? 'bg-danger/5' : changed ? 'bg-warning/5' : ''}>
                  <td>
                    <span className={`font-medium ${off ? 'text-body line-through decoration-1' : 'text-black dark:text-white'}`}>
                      {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                    </span>
                    <span className="block text-xs text-body">
                      {l.company}
                      {l.newMedicine && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New item</span>}
                    </span>
                  </td>
                  <td className="text-right">
                    {byBox(l) ? `${l.quantity} box` : l.quantity}
                    {byBox(l) && <span className="block whitespace-nowrap text-xs text-body">×{l.packSize} = {orderUnits(l)}</span>}
                  </td>
                  <td>
                    {off ? (
                      <>
                        <input
                          className="input py-1.5"
                          value={rejected[l.medicineId]}
                          maxLength={MAX_REASON}
                          placeholder="Reason, e.g. out of stock"
                          aria-label={`Why ${l.medicineName} is rejected`}
                          onChange={(e) => setRejected((r) => ({ ...r, [l.medicineId]: e.target.value }))}
                        />
                        <span className="mt-0.5 block h-4 text-xs text-danger">Not on your bill</span>
                      </>
                    ) : (
                    <>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className={`input py-1.5 ${v !== '' && bad(v) ? 'input-error' : ''}`}
                      value={v}
                      placeholder={byBox(l) ? 'Price per box' : 'Price per unit'}
                      aria-label={`Price ${byBox(l) ? 'per box' : 'per unit'} of ${l.medicineName}`}
                      onChange={(e) => setPrices((r) => ({ ...r, [l.medicineId]: e.target.value }))}
                    />
                    {/* Always takes its line, so typing never moves the dialog. */}
                    <span className={`mt-0.5 block h-4 text-xs text-body ${changed || byBox(l) ? '' : 'invisible'}`}>
                      {changed ? `old bill ${formatMoney(l.lastPrice ?? 0)}` : 'per box'}
                      {changed && byBox(l) ? ' a box' : ''}
                    </span>
                    </>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-right font-medium tabular-nums text-black dark:text-white">
                    {off ? <span className="badge bg-danger/10 text-danger">Rejected</span> : bad(v) ? '—' : formatMoney(round2(p * l.quantity))}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className={`btn-sm ${off ? 'btn-outline' : 'btn-outline text-danger hover:border-danger'}`}
                      aria-pressed={off}
                      aria-label={`${off ? 'Keep' : 'Reject'} ${l.medicineName}`}
                      onClick={() => toggle(l.medicineId)}
                    >
                      {off ? <ArrowUturnLeftIcon className="h-4 w-4" /> : <NoSymbolIcon className="h-4 w-4" />}
                      {off ? 'Keep' : 'Reject'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="text-right font-semibold text-black dark:text-white">
                New bill total{rejectedCount ? ` · ${kept.length} of ${order.items.length} medicines` : ''}
              </td>
              <td className="whitespace-nowrap text-right text-lg font-bold tabular-nums text-black dark:text-white">{formatMoney(total)}</td>
              <td />
            </tr>
            {order.orderBill && (
              <tr>
                <td colSpan={3} className="border-0 pt-0 text-right text-xs text-body">Old bill (pharmacy's prices)</td>
                <td className="whitespace-nowrap border-0 pt-0 text-right text-xs tabular-nums text-body">{formatMoney(order.orderBill.total)}</td>
                <td className="border-0" />
              </tr>
            )}
          </tfoot>
        </table>
      </div>
      <p className={`mt-3 h-4 text-xs text-danger ${anyBad || noneKept ? '' : 'invisible'}`}>
        {noneKept
          ? 'Every medicine is rejected: keep at least one, or ask the pharmacy to cancel the order.'
          : 'Enter a price above 0 for every medicine you supply.'}
      </p>
    </Modal>
  );
};

export default DispatchBillDialog;
