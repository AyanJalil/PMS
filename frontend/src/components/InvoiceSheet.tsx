import Logo from './Logo';
import { formatDateTime, formatMoney } from '../utils/common';
import type { Sale } from '../types';

// The printed bill. Used on the invoice page and, hidden on screen, on the
// sale screen so a completed sale can print straight away.
const InvoiceSheet = ({ sale }: { sale: Sale }) => (
  <>
    <div className="print-sheet card mx-auto max-w-3xl p-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stroke pb-6 dark:border-strokedark">
        <div>
          <Logo />
          <p className="mt-3 text-xs text-body">Sale invoice / receipt</p>
        </div>
        <div className="text-right text-sm">
          <p className="text-lg font-bold text-black dark:text-white">{sale.invoiceNo}</p>
          <p className="text-body">{formatDateTime(sale.createdAt)}</p>
          <p className="mt-1 text-body">Served by {sale.soldBy.name}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 border-b border-stroke py-5 text-sm sm:grid-cols-2 dark:border-strokedark">
        <div>
          <p className="text-xs font-semibold uppercase text-bodydark2">Patient</p>
          {sale.patient ? (
            <>
              <p className="mt-1 font-medium text-black dark:text-white">{sale.patient.name}</p>
              <p className="text-body">{sale.patient.phone}</p>
              {sale.patient.identifier && <p className="text-body">ID: {sale.patient.identifier}</p>}
            </>
          ) : (
            <p className="mt-1 text-body">Walk-in customer</p>
          )}
        </div>
        {sale.doctor && (
          <div className="sm:text-right">
            <p className="text-xs font-semibold uppercase text-bodydark2">Prescribed by</p>
            <p className="mt-1 font-medium text-black dark:text-white">{sale.doctor.name}</p>
          </div>
        )}
      </div>

      <table className="mt-5 w-full text-sm">
        <thead>
          <tr className="border-b border-stroke text-left text-xs uppercase text-bodydark2 dark:border-strokedark">
            <th className="py-2">#</th>
            <th className="py-2">Medicine</th>
            <th className="py-2 text-right">Qty</th>
            <th className="py-2 text-right">Unit price</th>
            <th className="py-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((l, i) => (
            <tr key={l.medicineId} className="border-b border-stroke dark:border-strokedark">
              <td className="py-3 align-top text-body">{i + 1}</td>
              <td className="py-3">
                <p className="font-medium text-black dark:text-white">
                  {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                </p>
                <p className="text-xs text-body">
                  {l.formula} · {l.company} · Batch {l.batches.map((b) => b.batchNo).join(', ')}
                </p>
              </td>
              <td className="py-3 text-right align-top">{l.quantity}</td>
              <td className="py-3 text-right align-top">{formatMoney(l.unitPrice)}</td>
              <td className="py-3 text-right align-top font-medium text-black dark:text-white">{formatMoney(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-5 flex justify-end">
        <div className="w-full max-w-xs">
          <div className="flex justify-between py-1 text-sm">
            <span className="text-body">Items</span>
            <span>{sale.items.reduce((s, l) => s + l.quantity, 0)} unit(s)</span>
          </div>
          <div className="mt-2 flex justify-between border-t-2 border-black pt-3 text-lg font-bold text-black dark:border-white dark:text-white">
            <span>Grand total</span>
            <span>{formatMoney(sale.grandTotal)}</span>
          </div>
        </div>
      </div>

      <p className="mt-10 text-center text-xs text-bodydark2">Thank you. Please keep this receipt for your records.</p>
    </div>
  </>
);

export default InvoiceSheet;
