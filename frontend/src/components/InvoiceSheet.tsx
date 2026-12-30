import { useEffect } from 'react';
import { PAYMENT_METHOD, RECEIPT_DEFAULTS, methodOf } from '../constants';
import useStore from '../store/store';
import { getReceiptSettings } from '../services/settings';
import { formatDate, formatMoney } from '../utils/common';
import type { ReceiptSettings, Sale } from '../types';

// The printed bill: a narrow till receipt (80 mm roll), not an A4 page. Used on
// the invoice page and, hidden on screen, on the sale screen so a completed sale
// can print straight away.

const num = (n: number) =>
  Number(n || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const Rule = () => <div className="my-1.5 border-t border-dashed border-black" />;

const Row = ({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) => (
  <div
    className={`flex justify-between gap-2 ${strong ? 'text-[14px] font-bold' : ''}`}
  >
    <span>{label}</span>
    <span className="tabular-nums">{value}</span>
  </div>
);

// receipt: the bill text to use (Bill Settings preview); by default the saved one.
const InvoiceSheet = ({ sale, receipt }: { sale: Sale; receipt?: ReceiptSettings }) => {
  const saved = useStore((s) => s.receipt);
  const setReceipt = useStore((s) => s.setReceipt);
  useEffect(() => {
    if (receipt) return;
    getReceiptSettings().then((res) => res.success && setReceipt(res.data));
  }, [receipt, setReceipt]);
  const STORE = receipt ?? saved ?? RECEIPT_DEFAULTS;

  const units = sale.items.reduce((s, l) => s + l.quantity, 0);
  const returned = sale.returnedTotal ?? 0;

  return (
    <div className="print-sheet receipt mx-auto w-[340px] max-w-full bg-white px-4 py-5 font-sans text-[12px] leading-snug text-black shadow-card">
      {/* Shop */}
      <div className="text-center">
        <p className="break-words text-[20px] font-bold uppercase leading-tight">
          {STORE.name}
        </p>
        {STORE.address && (
          <p className="mt-0.5 whitespace-pre-line">{STORE.address}</p>
        )}
        {STORE.phone && <p>PHONE : {STORE.phone}</p>}
        {STORE.licence && <p>{STORE.licence}</p>}
      </div>

      <div className="mt-2 flex justify-between gap-2">
        <span>Bill No: {sale.invoiceNo}</span>
        <span>Date: {formatDate(sale.createdAt, 'dd - MMM - yyyy')}</span>
      </div>
      <div className="flex justify-between gap-2">
        <span>Cashier: {sale.soldBy.name}</span>
        <span>{formatDate(sale.createdAt, 'hh:mm a')}</span>
      </div>
      {sale.patient && (
        <p>
          Patient: {sale.patient.name}
          {sale.patient.phone ? ` · ${sale.patient.phone}` : ''}
        </p>
      )}
      {sale.doctor && <p>Doctor: {sale.doctor.name}</p>}

      <Rule />

      {/* Lines */}
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left font-bold">
            <th className="w-5 pb-1 align-bottom">SN</th>
            <th className="pb-1 align-bottom">Item</th>
            <th className="w-7 pb-1 text-right align-bottom">Qty</th>
            <th className="w-14 pb-1 text-right align-bottom">Price</th>
            <th className="w-16 pb-1 text-right align-bottom">Amt</th>
          </tr>
          <tr>
            <td colSpan={5} className="p-0">
              <div className="border-t border-dashed border-black" />
            </td>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((l, i) => (
            <tr key={l.medicineId} className="align-top">
              <td className="pt-1.5">{i + 1}</td>
              <td className="pt-1.5 pr-1">
                {[l.medicineName, l.strength, l.dosageForm]
                  .filter(Boolean)
                  .join(' ')}
                {STORE.showBatch && l.batches.length > 0 && (
                  <span className="block text-[10px]">
                    Batch {l.batches.map((b) => b.batchNo).join(', ')}
                  </span>
                )}
                {(l.returnedQty ?? 0) > 0 && (
                  <span className="block text-[10px] font-semibold">
                    {l.returnedQty} returned
                  </span>
                )}
              </td>
              <td className="pt-1.5 text-right">{l.quantity}</td>
              <td className="pt-1.5 text-right tabular-nums">
                {num(l.unitPrice)}
              </td>
              <td className="pt-1.5 text-right tabular-nums">
                {num(l.lineTotal)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Rule />
      <div className="flex justify-between gap-2">
        <span>Subtotal</span>
        <span>{units}</span>
        <span className="tabular-nums">{formatMoney(sale.grandTotal)}</span>
      </div>
      <Rule />

      {/* Totals */}
      <div className="ml-auto w-[70%] space-y-0.5">
        <Row label="Grand total" value={formatMoney(sale.grandTotal)} strong />
        <Row label="Paid by" value={PAYMENT_METHOD[methodOf(sale.payment)].label} />
        {sale.payment?.reference && <Row label="Txn no." value={sale.payment.reference} />}
        {sale.payment?.cash != null && (
          <>
            <Row label="Cash" value={num(sale.payment.cash)} />
            <Row label="Change" value={num(sale.payment.change ?? 0)} />
          </>
        )}
        {returned > 0 && (
          <>
            <Row label="Returned" value={`− ${num(returned)}`} />
            <Row
              label="Net paid"
              value={formatMoney(sale.grandTotal - returned)}
              strong
            />
          </>
        )}
      </div>

      {(sale.returns?.length ?? 0) > 0 && (
        <>
          <Rule />
          <p className="font-bold">Returns</p>
          {sale.returns!.map((r) => (
            <div key={r.returnNo} className="mt-1">
              <div className="flex justify-between gap-2">
                <span>
                  {r.returnNo} · {formatDate(r.at, 'dd MMM, hh:mm a')}
                </span>
                <span className="tabular-nums">− {num(r.refund)}</span>
              </div>
              <p className="text-[10px]">
                {r.items
                  .map(
                    (x) =>
                      `${[x.medicineName, x.strength].filter(Boolean).join(' ')} × ${x.quantity}`,
                  )
                  .join(', ')}
                {r.reason ? ` · ${r.reason}` : ''}
              </p>
            </div>
          ))}
        </>
      )}

      {(STORE.footer || STORE.footerNote) && (
        <>
          <Rule />
          {STORE.footer && <p className="text-center">{STORE.footer}</p>}
          {STORE.footerNote && (
            <p className="whitespace-pre-line text-center text-[10px]">
              {STORE.footerNote}
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default InvoiceSheet;
