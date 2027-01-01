import { formatDateTime, formatMoney } from '../utils/common';
import type { OrderBill, VendorBill } from '../types';

// An order's two bills side by side: the old bill (at the pharmacy's cost,
// written when the order was sent) and the new bill (the vendor's, written when
// they dispatch). A price the vendor changed shows by how much. Used on the
// staff and the vendor order pages, inside their medicines table.

type Bills = { orderBill?: OrderBill | null; bill?: VendorBill | null };

const TH = 'py-2 whitespace-nowrap pl-4 text-right';
const TD = 'py-2.5 whitespace-nowrap pl-4 text-right';

/** How many table columns the bills add. */
export const billColumns = ({ orderBill, bill }: Bills) => (orderBill ? 1 : 0) + (bill ? 1 : 0) + (orderBill || bill ? 1 : 0);

export const BillHeads = ({ orderBill, bill }: Bills) => (
  <>
    {orderBill && <th className={TH}>{bill ? 'Old price' : 'Price'}</th>}
    {bill && <th className={TH}>{orderBill ? 'New price' : 'Price'}</th>}
    {(orderBill || bill) && <th className={TH}>Amount</th>}
  </>
);

const lineOf = <T extends { medicineId: string }>(b: { items: T[] } | null | undefined, id: string) =>
  b?.items.find((x) => x.medicineId === id);

/** A line the vendor rejected on their bill (not on it, not received). */
export const rejectedLine = (bill: VendorBill | null | undefined, medicineId: string) =>
  bill?.rejected?.find((x) => x.medicineId === medicineId);

export const BillCells = ({ medicineId, byBox, orderBill, bill }: Bills & { medicineId: string; byBox?: boolean }) => {
  const old = lineOf(orderBill, medicineId);
  const neu = lineOf(bill, medicineId);
  const off = rejectedLine(bill, medicineId);
  if (off)
    return (
      <>
        {orderBill && (
          <td className={`${TD} text-body line-through decoration-1`}>
            {old?.unitPrice != null ? formatMoney(old.unitPrice) : '—'}
          </td>
        )}
        <td className={TD} colSpan={2}>
          <span className="badge bg-danger/10 text-danger">Rejected by vendor</span>
          {off.reason && (
            <span className="ml-auto block max-w-[16rem] truncate whitespace-nowrap pt-0.5 text-xs text-body" title={off.reason}>
              {off.reason}
            </span>
          )}
        </td>
      </>
    );
  const diff = old?.unitPrice != null && neu ? Math.round((neu.unitPrice - old.unitPrice) * 100) / 100 : 0;
  const per = byBox ? <span className="block text-xs font-normal text-body">per box</span> : null;
  return (
    <>
      {orderBill && (
        <td className={`${TD} ${bill ? 'text-body' : ''}`}>
          {old?.unitPrice != null ? formatMoney(old.unitPrice) : <span className="text-xs text-bodydark2">new · no price</span>}
          {!bill && per}
        </td>
      )}
      {bill && (
        <td className={TD}>
          <span className={diff ? 'font-semibold text-black dark:text-white' : ''}>{formatMoney(neu?.unitPrice ?? 0)}</span>
          {diff !== 0 ? (
            <span className={`block text-xs font-medium ${diff > 0 ? 'text-danger' : 'text-success'}`}>
              {diff > 0 ? '▲' : '▼'} {formatMoney(Math.abs(diff))}
            </span>
          ) : (
            per
          )}
        </td>
      )}
      {(orderBill || bill) && (
        <td className={`${TD} font-medium text-black dark:text-white`}>
          {neu ? formatMoney(neu.amount) : old?.amount != null ? formatMoney(old.amount) : '—'}
        </td>
      )}
    </>
  );
};

/** The totals under the table: old bill, new bill and what changed. */
export const BillTotals = ({
  orderBill,
  bill,
  vendorName,
  forVendor = false,
  paidAt,
}: Bills & { vendorName?: string; forVendor?: boolean; paidAt?: string | null }) => {
  if (!orderBill && !bill) return null;
  const unpriced = orderBill?.items.filter((l) => l.unitPrice == null).length ?? 0;
  const changed =
    orderBill && bill
      ? bill.items.filter((n) => {
          const o = lineOf(orderBill, n.medicineId);
          return o?.unitPrice != null && o.unitPrice !== n.unitPrice;
        }).length
      : 0;
  // Rejected lines are not on the new bill: compare with the rest of the old one.
  const rejected = bill?.rejected ?? [];
  const rejectedOld = Math.round(rejected.reduce((s, r) => s + (lineOf(orderBill, r.medicineId)?.amount ?? 0), 0) * 100) / 100;
  const diff = orderBill && bill ? Math.round((bill.total - (orderBill.total - rejectedOld)) * 100) / 100 : 0;
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-stroke pt-3 text-sm dark:border-strokedark">
      {orderBill && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-body">
            {forVendor ? "Pharmacy's bill" : 'Old bill'} · at {forVendor ? 'their' : 'our'} purchase cost when sent ·{' '}
            {formatDateTime(orderBill.at)}
            {unpriced ? ` · ${unpriced} new medicine(s) without a price` : ''}
          </span>
          <span className={`font-semibold ${bill ? 'text-body line-through decoration-1' : 'text-lg font-bold text-black dark:text-white'}`}>
            {bill ? '' : 'Total '}
            {formatMoney(orderBill.total)}
          </span>
        </div>
      )}
      {bill && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-body">
            {forVendor ? 'Your bill' : `New bill from ${vendorName ?? 'vendor'}`} · {formatDateTime(bill.at)}
            {paidAt ? ` · paid ${formatDateTime(paidAt)}` : ''}
          </span>
          <span className="text-lg font-bold text-black dark:text-white">Total {formatMoney(bill.total)}</span>
        </div>
      )}
      {rejected.length > 0 && (
        <p className="text-right text-xs font-medium text-danger">
          {rejected.length} medicine(s) rejected by {forVendor ? 'you' : (vendorName ?? 'the vendor')}: not on the new bill
          {rejectedOld ? ` · ${formatMoney(rejectedOld)} of the old bill` : ''}
        </p>
      )}
      {orderBill && bill && (
        <p className={`text-right text-xs font-medium ${diff > 0 ? 'text-danger' : diff < 0 ? 'text-success' : 'text-body'}`}>
          {changed === 0 && diff === 0
            ? 'Same prices as the old bill'
            : `${changed} price(s) changed · ${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatMoney(Math.abs(diff))} against the old bill${rejected.length ? ' (same medicines)' : ''}${unpriced ? ' (new medicines were not on it)' : ''}`}
        </p>
      )}
    </div>
  );
};
