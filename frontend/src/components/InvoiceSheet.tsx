import { Fragment, useEffect, type ReactNode } from 'react';
import { PAYMENT_METHOD, RECEIPT_DEFAULTS, methodOf } from '../constants';
import useStore from '../store/store';
import { getReceiptSettings } from '../services/settings';
import { formatDate, formatMoney, lineQtyText } from '../utils/common';
import type { ReceiptSettings, Sale, SaleLine } from '../types';
import { isWide, normalizeLayout, type BillColumn, type BillField } from '../utils/billLayout';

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
// unpaid: a bill from the bill counter, printed for the customer to pay at the
// cash counter (its number is the bill's; no payment yet).
const InvoiceSheet = ({ sale, receipt, unpaid = false }: { sale: Sale; receipt?: ReceiptSettings; unpaid?: boolean }) => {
  const saved = useStore((s) => s.receipt);
  const setReceipt = useStore((s) => s.setReceipt);
  useEffect(() => {
    if (receipt) return;
    getReceiptSettings().then((res) => res.success && setReceipt(res.data));
  }, [receipt, setReceipt]);
  const STORE = receipt ?? saved ?? RECEIPT_DEFAULTS;

  const units = sale.items.reduce((s, l) => s + l.quantity, 0);
  const returned = sale.returnedTotal ?? 0;
  const layout = normalizeLayout(STORE.layout);

  // The small fields that can sit two to a row; null when there is nothing to print.
  const small: Partial<Record<BillField, ReactNode>> = {
    invoiceNo: `Bill No: ${sale.invoiceNo}`,
    date: `Date: ${formatDate(sale.createdAt, 'dd - MMM - yyyy')}`,
    cashier: `${unpaid ? 'Billed by' : 'Cashier'}: ${sale.soldBy.name}`,
    time: formatDate(sale.createdAt, 'hh:mm a'),
    patient: sale.patient ? `Patient: ${sale.patient.name}${sale.patient.phone ? ` · ${sale.patient.phone}` : ''}` : null,
    doctor: sale.doctor ? `Doctor: ${sale.doctor.name}` : null,
  };

  // The medicines table, one cell per column in the order set in Bill Settings.
  const COL: Record<BillColumn, { head: string; className: string }> = {
    sn: { head: 'SN', className: 'w-5' },
    item: { head: 'Item', className: 'pr-1' },
    qty: { head: 'Qty', className: 'w-9 text-right' },
    price: { head: 'Price', className: 'w-14 text-right tabular-nums' },
    amount: { head: 'Amt', className: 'w-16 text-right tabular-nums' },
  };
  const cols = layout.columns;
  const lineCell = (c: BillColumn, l: SaleLine, i: number): ReactNode => {
    switch (c) {
      case 'sn':
        return i + 1;
      case 'item':
        return (
          <>
            {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
            {STORE.showBatch && l.batches.length > 0 && (
              <span className="block text-[10px]">Batch {l.batches.map((b) => b.batchNo).join(', ')}</span>
            )}
            {l.boxes ? <span className="block text-[10px]">Box of {l.packSize}</span> : null}
            {(l.returnedQty ?? 0) > 0 && (
              <span className="block text-[10px] font-semibold">
                {l.boxes ? lineQtyText({ quantity: l.returnedQty!, boxes: l.returnedBoxes, packSize: l.packSize }) : l.returnedQty} returned
              </span>
            )}
          </>
        );
      case 'qty':
        return l.boxes ? `${l.boxes} bx` : l.quantity;
      case 'price':
        return num(l.boxes ? (l.boxPrice ?? 0) : l.unitPrice);
      case 'amount':
        return num(l.boxes ? l.boxes * (l.boxPrice ?? 0) : (l.grossTotal ?? l.lineTotal));
    }
  };
  // A line sold by the box: its loose units on a row below.
  const looseCell = (c: BillColumn, l: SaleLine, loose: number): ReactNode =>
    c === 'item' ? <span className="text-[10px]">+ loose</span> : c === 'qty' ? loose : c === 'price' ? num(l.unitPrice) : c === 'amount' ? num(loose * l.unitPrice) : null;

  const block = (f: BillField): ReactNode => {
    switch (f) {
      case 'logo':
        return STORE.logo ? (
          <img src={STORE.logo} alt="" className="mx-auto mb-1 block max-h-[20mm] max-w-[60mm] object-contain" />
        ) : null;
      case 'shop':
        return (
          <div className="mb-2 text-center">
            <p className="break-words text-[20px] font-bold uppercase leading-tight">{STORE.name}</p>
            {STORE.address && <p className="mt-0.5 whitespace-pre-line">{STORE.address}</p>}
            {STORE.phone && <p>PHONE : {STORE.phone}</p>}
            {STORE.licence && <p>{STORE.licence}</p>}
          </div>
        );
      case 'items':
        return (
          <>
            <Rule />
            <table className="w-full border-collapse">
              <thead>
                <tr className="text-left font-bold">
                  {cols.map((c) => (
                    <th key={c} className={`pb-1 align-bottom ${COL[c].className}`}>
                      {COL[c].head}
                    </th>
                  ))}
                </tr>
                <tr>
                  <td colSpan={cols.length} className="p-0">
                    <div className="border-t border-dashed border-black" />
                  </td>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((l, i) => {
                  const loose = l.boxes ? l.quantity - l.boxes * (l.packSize ?? 0) : 0;
                  return (
                    <Fragment key={l.medicineId}>
                      <tr className="align-top">
                        {cols.map((c) => (
                          <td key={c} className={`pt-1.5 ${COL[c].className}`}>
                            {lineCell(c, l, i)}
                          </td>
                        ))}
                      </tr>
                      {loose > 0 && (
                        <tr className="align-top">
                          {cols.map((c) => (
                            <td key={c} className={COL[c].className}>
                              {looseCell(c, l, loose)}
                            </td>
                          ))}
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            <Rule />
            <div className="flex justify-between gap-2">
              <span>Subtotal</span>
              <span>{units}</span>
              <span className="tabular-nums">{formatMoney(sale.subTotal ?? sale.grandTotal)}</span>
            </div>
            <Rule />
          </>
        );
      case 'totals':
        return (
          <div className="ml-auto w-[70%] space-y-0.5">
            {(sale.discount ?? 0) > 0 && (
              <Row
                label={`Discount${sale.discountPercent != null ? ` (${sale.discountPercent}%)` : ''}`}
                value={`− ${num(sale.discount!)}`}
              />
            )}
            <Row label="Grand total" value={formatMoney(sale.grandTotal)} strong />
            {unpaid ? (
              <Row label="Pay at" value="Cash counter" strong />
            ) : (
              <Row label="Paid by" value={PAYMENT_METHOD[methodOf(sale.payment)].label} />
            )}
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
                <Row label="Net paid" value={formatMoney(sale.grandTotal - returned)} strong />
              </>
            )}
          </div>
        );
      case 'returns':
        return (sale.returns?.length ?? 0) > 0 ? (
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
                  {r.items.map((x) => `${[x.medicineName, x.strength].filter(Boolean).join(' ')} × ${x.quantity}`).join(', ')}
                  {r.reason ? ` · ${r.reason}` : ''}
                </p>
              </div>
            ))}
          </>
        ) : null;
      case 'footer':
        return STORE.footer || STORE.footerNote ? (
          <>
            <Rule />
            {STORE.footer && <p className="text-center">{STORE.footer}</p>}
            {STORE.footerNote && <p className="whitespace-pre-line text-center text-[10px]">{STORE.footerNote}</p>}
          </>
        ) : null;
      default:
        return null;
    }
  };

  return (
    // box-content: the text area is 76 mm wide on screen too, exactly as printed
    // (print.css drops the padding), so the preview wraps lines like the paper.
    <div className="print-sheet receipt mx-auto box-content w-[76mm] bg-white px-4 py-5 font-sans text-[12px] leading-snug text-black shadow-card">
      {layout.rows.map((row) => {
        const key = row.join('-');
        if (isWide(row[0])) return <Fragment key={key}>{block(row[0])}</Fragment>;
        // One or two small fields: left and right on one line.
        const [left, right] = row.map((f) => small[f] ?? null);
        if (left == null && right == null) return null;
        return (
          <div key={key} className="flex justify-between gap-2">
            <span>{left}</span>
            {row.length > 1 && <span className="text-right">{right}</span>}
          </div>
        );
      })}
    </div>
  );
};

export default InvoiceSheet;
