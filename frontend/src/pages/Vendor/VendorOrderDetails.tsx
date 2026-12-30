import { Fragment, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { CheckIcon, PrinterIcon, TruckIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import ConfirmationModal from '../../components/ConfirmationDialog/ConfirmationModal';
import EmptyState from '../../components/EmptyState';
import Logo from '../../components/Logo';
import { PaymentStatusBadge, RequestStatusBadge } from '../../components/StatusBadge';
import DispatchBillDialog from './DispatchBillDialog';
import Loader from '../../common/Loader';
import { REQUEST_STATUS } from '../../constants';
import { acceptVendorOrder, getVendorOrder } from '../../services/purchaseRequests';
import { formatDateTime, formatMoney } from '../../utils/common';
import type { VendorOrder } from '../../types';

// Vendor portal: one order, printable. Accept it, then dispatch it with a bill.
const VendorOrderDetails = () => {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<VendorOrder | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [billOpen, setBillOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getVendorOrder(id).then((res) => {
      if (!res.success) {
        setNotFound(true);
        toast.error(res.message);
        return;
      }
      setOrder(res.data);
    });
  }, [id]);

  if (notFound) return <EmptyState text="Order not found" />;
  if (!order) return <Loader fullScreen={false} />;

  const accept = async () => {
    setBusy(true);
    const res = await acceptVendorOrder(order.id);
    setBusy(false);
    setConfirm(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Accepted');
    // Reload: the single order carries the last prices for the bill.
    const full = await getVendorOrder(order.id);
    setOrder(full.success ? full.data : res.data);
  };
  const billLine = new Map((order.bill?.items ?? []).map((l) => [l.medicineId, l]));

  const groups = order.items.reduce<Record<string, VendorOrder['items']>>((g, l) => {
    (g[l.company] ??= []).push(l);
    return g;
  }, {});
  const units = order.items.reduce((n, l) => n + l.quantity, 0);

  return (
    <>
      <Breadcrumb
        back={{ to: '/vendor-orders', label: 'Orders' }}
        pageName={`Order ${order.requestNo}`}
        actions={
          <>
            {order.status === 'ordered' && (
              <button className="btn-primary" onClick={() => setConfirm(true)}>
                <CheckIcon className="h-4 w-4" /> Accept order
              </button>
            )}
            {order.status === 'accepted' && (
              <button className="btn-primary" onClick={() => setBillOpen(true)}>
                <TruckIcon className="h-4 w-4" /> Dispatch &amp; send bill
              </button>
            )}
            <button className="btn-outline" onClick={() => window.print()}>
              <PrinterIcon className="h-4 w-4" /> Print
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="print-sheet card p-6 xl:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stroke pb-5 dark:border-strokedark">
            <div>
              <Logo />
              <p className="mt-3 text-xs text-body">Purchase order</p>
            </div>
            <div className="text-right text-sm">
              <p className="text-lg font-bold text-black dark:text-white">{order.requestNo}</p>
              <p className="text-body">{formatDateTime(order.orderedAt ?? order.createdAt)}</p>
              <p className="mt-1 flex justify-end gap-1">
                <RequestStatusBadge status={order.status} />
                {order.payment && <PaymentStatusBadge status={order.payment.status} />}
              </p>
            </div>
          </div>
          <p className="mt-4 text-sm">
            <span className="text-body">To:</span>{' '}
            <span className="font-medium text-black dark:text-white">{order.vendor.name}</span>
          </p>
          {order.note && (
            <p className="mt-1 text-sm">
              <span className="text-body">Note:</span> {order.note}
            </p>
          )}

          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b border-stroke text-left text-xs uppercase text-bodydark2 dark:border-strokedark">
                <th className="py-2">Medicine</th>
                <th className="py-2">Formula</th>
                <th className="py-2 whitespace-nowrap pl-4 text-right">Quantity</th>
                {order.bill && <th className="py-2 whitespace-nowrap pl-4 text-right">Price</th>}
                {order.bill && <th className="py-2 whitespace-nowrap pl-4 text-right">Amount</th>}
              </tr>
            </thead>
            <tbody>
              {Object.entries(groups).map(([company, lines]) => (
                <Fragment key={company}>
                  <tr className="bg-gray-2 dark:bg-meta-4">
                    <td colSpan={order.bill ? 5 : 3} className="px-2 py-2 text-xs font-semibold uppercase text-black dark:text-white">
                      {company} · {lines.length} item(s)
                    </td>
                  </tr>
                  {lines.map((l) => (
                    <tr key={l.medicineId} className="border-b border-stroke dark:border-strokedark">
                      <td className="py-2.5 font-medium text-black dark:text-white">
                        {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                        {l.newMedicine && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New item</span>}
                      </td>
                      <td className="py-2.5 text-body">{l.formula}</td>
                      <td className="py-2.5 whitespace-nowrap pl-4 text-right font-medium text-black dark:text-white">{l.quantity}</td>
                      {order.bill && <td className="py-2.5 whitespace-nowrap pl-4 text-right">{formatMoney(billLine.get(l.medicineId)?.unitPrice ?? 0)}</td>}
                      {order.bill && (
                        <td className="py-2.5 whitespace-nowrap pl-4 text-right font-medium text-black dark:text-white">
                          {formatMoney(billLine.get(l.medicineId)?.amount ?? 0)}
                        </td>
                      )}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-right text-sm text-body">
            {order.items.length} medicine(s) · <span className="font-semibold text-black dark:text-white">{units} units</span>
          </p>
          {order.bill && (
            <p className="mt-2 border-t border-stroke pt-3 text-right text-lg font-bold text-black dark:border-strokedark dark:text-white">
              Bill total {formatMoney(order.bill.total)}
            </p>
          )}
        </div>

        <div className="no-print flex flex-col gap-6">
          <div className="card p-5 text-sm">
            <h3 className="card-title mb-3">History</h3>
            <ol className="flex flex-col gap-3">
              {order.history.map((h, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="font-medium text-black dark:text-white">{REQUEST_STATUS[h.status]?.label ?? h.status}</span>
                  <span className="text-right text-body">
                    {formatDateTime(h.at)}
                    <span className="block text-xs">{h.by.name}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
          {order.status === 'ordered' && (
            <p className="rounded-md bg-meta-5/10 px-4 py-3 text-xs text-meta-5">
              Accept the order to let the pharmacy know you received it.
            </p>
          )}
          {order.status === 'accepted' && (
            <p className="rounded-md bg-meta-5/10 px-4 py-3 text-xs text-meta-5">
              When you send the medicines, dispatch the order and enter your price for each one. The bill goes to the pharmacy.
            </p>
          )}
          {order.payment && (
            <p className={`rounded-md px-4 py-3 text-xs ${order.payment.status === 'paid' ? 'bg-success/10 text-success' : 'bg-warning/10 text-[#B45309]'}`}>
              {order.payment.status === 'paid'
                ? `The pharmacy paid this bill${order.payment.paidAt ? ` on ${formatDateTime(order.payment.paidAt)}` : ''}.`
                : 'The pharmacy received the order; payment is pending.'}
            </p>
          )}
        </div>
      </div>

      <ConfirmationModal
        isOpen={confirm}
        close={() => setConfirm(false)}
        onConfirm={accept}
        busy={busy}
        title="Accept order"
        message={`Accept ${order.requestNo}? The pharmacy will see that you received the order.`}
        confirmLabel="Accept"
      />

      <DispatchBillDialog isOpen={billOpen} close={() => setBillOpen(false)} order={order} onDone={setOrder} />
    </>
  );
};

export default VendorOrderDetails;
