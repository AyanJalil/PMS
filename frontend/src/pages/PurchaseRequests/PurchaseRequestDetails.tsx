import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { ArchiveBoxArrowDownIcon, BanknotesIcon, CheckCircleIcon, CheckIcon, PaperAirplaneIcon, PrinterIcon, XCircleIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import ConfirmationModal from '../../components/ConfirmationDialog/ConfirmationModal';
import Modal from '../../components/Dialog/Modal';
import ReceiveRequestDialog from '../../components/ReceiveRequestDialog';
import EmptyState from '../../components/EmptyState';
import Logo from '../../components/Logo';
import { PaymentStatusBadge, RequestStatusBadge } from '../../components/StatusBadge';
import Loader from '../../common/Loader';
import useStore from '../../store/store';
import { REQUEST_STATUS } from '../../constants';
import { getPurchaseRequest, markRequestPaid, setPurchaseRequestStatus } from '../../services/purchaseRequests';
import { getUsers } from '../../services/users';
import { byBox, formatDate, formatDateTime, formatMoney, orderQtyText, orderUnits } from '../../utils/common';
import { BillCells, BillHeads, BillTotals, billColumns } from '../../components/BillCompare';
import type {
  ManagedUser,
  PurchaseRequest,
  PurchaseRequestLine,
  PurchaseRequestSource,
  PurchaseRequestStatus,
} from '../../types';

// What the admin can do next. Accepting and dispatching are the vendor's steps.
const ACTIONS: Record<PurchaseRequestSource, Partial<Record<PurchaseRequestStatus, PurchaseRequestStatus[]>>> = {
  staff: {
    pending: ['ordered', 'cancelled'],
    ordered: ['cancelled'],
    accepted: ['cancelled'],
    dispatched: ['received', 'cancelled'],
  },
  doctor: {
    pending: ['approved', 'cancelled'],
    approved: ['received', 'cancelled'],
  },
};

const ACTION_TEXT: Partial<Record<PurchaseRequestStatus, { label: string; message: string }>> = {
  ordered: { label: 'Send to vendor', message: '' },
  approved: {
    label: 'Approve',
    message: "Approve this doctor's request? It stays with you: no vendor or bill. Mark it received once the medicines arrive.",
  },
  received: {
    label: 'Mark as received',
    message:
      'Mark this request as received? Stock is not added automatically: enter each delivery with “Receive stock” on the medicine (batch and expiry).',
  },
  cancelled: { label: 'Cancel request', message: 'Cancel this purchase request?' },
};

const PurchaseRequestDetails = () => {
  const { id = '' } = useParams();
  const location = useLocation();
  const isDoctor = useStore((s) => s.userDetails?.role) === 'doctor';
  const [pr, setPr] = useState<PurchaseRequest | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [confirm, setConfirm] = useState<PurchaseRequestStatus | null>(null);
  const [busy, setBusy] = useState(false);
  // Sending to a vendor: the active vendors to pick from.
  const [vendors, setVendors] = useState<ManagedUser[] | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [payAsk, setPayAsk] = useState(false);
  const [stockAsk, setStockAsk] = useState(false);

  useEffect(() => {
    getPurchaseRequest(id).then((res) => {
      if (!res.success) {
        setNotFound(true);
        toast.error(res.message);
        return;
      }
      setPr(res.data);
    });
  }, [id]);

  if (notFound) return <EmptyState text="Purchase request not found" />;
  if (!pr) return <Loader fullScreen={false} />;
  const source: PurchaseRequestSource = pr.source ?? 'staff';
  const actions = ACTIONS[source][pr.status] ?? [];
  // A vendor order's receive opens the bill dialog; a doctor's request just confirms.
  const billReceive = confirm === 'received' && source === 'staff';
  // A vendor order received before receiving added stock: add it now.
  const needsStock =
    !isDoctor && source === 'staff' && pr.status === 'received' && !!pr.bill && !(pr.stockReceived?.length ?? 0);

  const pay = async () => {
    setBusy(true);
    const res = await markRequestPaid(pr.id);
    setBusy(false);
    setPayAsk(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Marked paid');
    setPr(res.data);
  };

  const ask = (s: PurchaseRequestStatus) => {
    setConfirm(s);
    if (s === 'ordered' && vendors === null)
      getUsers({ role: 'vendor' }).then((res) => {
        const list = res.success ? res.data.filter((u) => u.isActive) : [];
        setVendors(list);
        // The vendor it was made for (its medicines' default or cheapest) comes first.
        const planned = pr.plannedVendor?.id;
        if (planned && list.some((v) => v.id === planned)) setVendorId(planned);
        else if (list.length === 1) setVendorId(list[0].id);
      });
  };

  const apply = async () => {
    if (!confirm || busy) return;
    if (confirm === 'ordered' && !vendorId) return;
    setBusy(true);
    const res = await setPurchaseRequestStatus(pr.id, confirm, confirm === 'ordered' ? vendorId : undefined);
    setBusy(false);
    setConfirm(null);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Updated');
    setPr(res.data);
  };

  // Lines grouped by company: one block per supplier.
  const groups = pr.items.reduce<Record<string, PurchaseRequestLine[]>>((g, l) => {
    (g[l.company] ??= []).push(l);
    return g;
  }, {});
  const units = pr.items.reduce((n, l) => n + orderUnits(l), 0);
  // Back goes to the page this request was opened from; opened directly, to the list.
  const back = (location.state as { from?: { to: string; label: string } } | null)?.from ?? {
    to: '/purchase-requests',
    label: 'Purchase Requests',
  };

  return (
    <>
      <Breadcrumb
        back={back}
        pageName={`Purchase request ${pr.requestNo}`}
        actions={
          <>
            {needsStock && (
              <button className="btn-primary" onClick={() => setStockAsk(true)}>
                <ArchiveBoxArrowDownIcon className="h-4 w-4" /> Add to stock
              </button>
            )}
            {!isDoctor && pr.payment?.status === 'pending' && (
              <button className="btn-primary" onClick={() => setPayAsk(true)}>
                <BanknotesIcon className="h-4 w-4" /> Mark bill paid
              </button>
            )}
            {!isDoctor &&
              actions.map((s) => (
                <button
                  key={s}
                  className={s === 'cancelled' ? 'btn-outline text-danger' : 'btn-primary'}
                  onClick={() => ask(s)}
                >
                  {s === 'ordered' && <PaperAirplaneIcon className="h-4 w-4" />}
                  {s === 'approved' && <CheckIcon className="h-4 w-4" />}
                  {s === 'received' && <CheckCircleIcon className="h-4 w-4" />}
                  {s === 'cancelled' && <XCircleIcon className="h-4 w-4" />}
                  {ACTION_TEXT[s]?.label}
                </button>
              ))}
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
              <p className="mt-3 text-xs text-body">{source === 'doctor' ? "Doctor's purchase request" : 'Vendor order'}</p>
            </div>
            <div className="text-right text-sm">
              <p className="text-lg font-bold text-black dark:text-white">{pr.requestNo}</p>
              <p className="text-body">{formatDateTime(pr.createdAt)}</p>
              <p className="mt-1 flex justify-end gap-1">
                <RequestStatusBadge status={pr.status} />
                {pr.payment && <PaymentStatusBadge status={pr.payment.status} />}
              </p>
            </div>
          </div>
          {pr.doctor && pr.period ? (
            <p className="mt-4 text-sm">
              <span className="text-body">Doctor:</span> <span className="font-medium text-black dark:text-white">{pr.doctor.name}</span>
              <span className="text-body"> · sales {formatDate(pr.period.from)} – {formatDate(pr.period.to)}</span>
            </p>
          ) : (
            <p className="mt-4 text-sm text-body">Ordered by hand by {pr.createdBy.name}</p>
          )}
          {pr.vendor ? (
            <p className="mt-1 text-sm">
              <span className="text-body">Vendor:</span> <span className="font-medium text-black dark:text-white">{pr.vendor.name}</span>
            </p>
          ) : (
            pr.plannedVendor && (
              <p className="mt-1 text-sm">
                <span className="text-body">For vendor:</span>{' '}
                <span className="font-medium text-black dark:text-white">{pr.plannedVendor.name}</span>{' '}
                <span className="text-xs text-body">(default or lowest price for these medicines; you can pick another when sending)</span>
              </p>
            )
          )}
          {pr.note && <p className="mt-1 text-sm"><span className="text-body">Note:</span> {pr.note}</p>}

          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b border-stroke text-left text-xs uppercase text-bodydark2 dark:border-strokedark">
                <th className="py-2">Medicine</th>
                <th className="py-2">Formula</th>
                <th className="py-2 whitespace-nowrap pl-4 text-right">Sold</th>
                <th className="py-2 whitespace-nowrap pl-4 text-right">To buy</th>
                {!isDoctor && <BillHeads orderBill={pr.orderBill} bill={pr.bill} />}
              </tr>
            </thead>
            <tbody>
              {Object.entries(groups).map(([company, lines]) => (
                <Fragment key={company}>
                  <tr className="bg-gray-2 dark:bg-meta-4">
                    <td colSpan={4 + (isDoctor ? 0 : billColumns(pr))} className="px-2 py-2 text-xs font-semibold uppercase text-black dark:text-white">
                      {company} · {lines.length} item(s)
                    </td>
                  </tr>
                  {lines.map((l) => (
                    <tr key={l.medicineId} className="border-b border-stroke dark:border-strokedark">
                      <td className="py-2.5">
                        {isDoctor || l.newMedicine ? (
                          <span className="font-medium text-black dark:text-white">
                            {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                            {l.newMedicine && <span className="badge ml-2 bg-meta-5/15 text-meta-5">New medicine</span>}
                          </span>
                        ) : (
                          <Link to={`/medicines/${l.medicineId}`} className="font-medium text-black hover:text-primary dark:text-white">
                            {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                          </Link>
                        )}
                      </td>
                      <td className="py-2.5 text-body">{l.formula}</td>
                      <td className="py-2.5 whitespace-nowrap pl-4 text-right text-body">{l.soldQty || '—'}</td>
                      <td className="py-2.5 whitespace-nowrap pl-4 text-right font-medium text-black dark:text-white">
                        {orderQtyText(l)}
                        {byBox(l) && <span className="block text-xs font-normal text-body">of {l.packSize} · {orderUnits(l)} units</span>}
                      </td>
                      {!isDoctor && (
                        <BillCells medicineId={l.medicineId} byBox={byBox(l)} orderBill={pr.orderBill} bill={pr.bill} />
                      )}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-right text-sm text-body">
            {pr.items.length} medicine(s) · <span className="font-semibold text-black dark:text-white">{units} units</span>
          </p>
          {!isDoctor && (
            <BillTotals
              orderBill={pr.orderBill}
              bill={pr.bill}
              vendorName={pr.vendor?.name}
              paidAt={pr.payment?.status === 'paid' ? pr.payment.paidAt : null}
            />
          )}
        </div>

        <div className="no-print flex flex-col gap-6">
          <div className="card p-5 text-sm">
            <h3 className="card-title mb-3">History</h3>
            <ol className="flex flex-col gap-3">
              {pr.history.map((h, i) => (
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
          {!isDoctor && (pr.priceUpdates?.length ?? 0) > 0 && (
            <div className="card p-5 text-sm">
              <h3 className="card-title mb-3">Inventory updated on receiving</h3>
              <ul className="flex flex-col gap-3">
                {pr.priceUpdates!.map((p) => (
                  <li key={p.medicineId}>
                    <span className="font-medium text-black dark:text-white">{p.medicineName}</span>
                    {p.added && (
                      <span className="block text-xs text-body">
                        Added to the inventory · cost {formatMoney(p.purchaseCost)}, sale {formatMoney(p.salePrice)}
                        {p.packPrice != null ? `, box ${formatMoney(p.packPrice)}` : ''}
                      </span>
                    )}
                    {!p.added && p.purchaseCost !== p.oldPurchaseCost && (
                      <span className="block text-xs text-body">
                        Cost {formatMoney(p.oldPurchaseCost)} → {formatMoney(p.purchaseCost)}
                        {p.stockUpdated > 0 ? ` (also ${p.stockUpdated} in stock)` : ''}
                      </span>
                    )}
                    {!p.added && p.salePrice !== p.oldSalePrice && (
                      <span className="block text-xs text-body">
                        Sale {formatMoney(p.oldSalePrice)} → {formatMoney(p.salePrice)}
                      </span>
                    )}
                    {!p.added && (p.packPrice != null || p.oldPackPrice != null) && (
                      <span className="block text-xs text-body">
                        Box {p.oldPackPrice != null ? formatMoney(p.oldPackPrice) : 'units × price'} →{' '}
                        {p.packPrice != null ? formatMoney(p.packPrice) : 'units × price'}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {needsStock && (
            <p className="rounded-md bg-danger/10 px-4 py-3 text-xs text-danger">
              Received, but these medicines are not in the stock yet. Use “Add to stock” to enter each batch and expiry.
            </p>
          )}
          {!isDoctor && (pr.stockReceived?.length ?? 0) > 0 && (
            <div className="card p-5 text-sm">
              <h3 className="card-title mb-3">Added to stock</h3>
              <ul className="flex flex-col gap-3">
                {pr.stockReceived!.map((x) => (
                  <li key={x.medicineId}>
                    <span className="font-medium text-black dark:text-white">{x.medicineName}</span>
                    <span className="block text-xs text-body">
                      {x.boxes ? `${x.boxes} box (${x.quantity} units)` : `${x.quantity} units`} · batch {x.batchNo} · expires {formatDate(x.expiryDate)}
                    </span>
                  </li>
                ))}
              </ul>
              {pr.stockReceivedAt && <p className="mt-3 text-xs text-body">On {formatDateTime(pr.stockReceivedAt)}</p>}
            </div>
          )}
          {!isDoctor && pr.status === 'ordered' && pr.vendor && (
            <p className="rounded-md bg-gray-2 px-4 py-3 text-xs text-body dark:bg-meta-4">
              Sent to {pr.vendor.name}. Waiting for them to accept it.
            </p>
          )}
          {!isDoctor && pr.status === 'accepted' && pr.vendor && (
            <p className="rounded-md bg-gray-2 px-4 py-3 text-xs text-body dark:bg-meta-4">
              {pr.vendor.name} accepted the order. Their bill comes with it when they dispatch.
            </p>
          )}
          {!isDoctor && (pr.status === 'dispatched' || pr.status === 'approved') && (
            <p className="rounded-md bg-meta-5/10 px-4 py-3 text-xs text-meta-5">
              {pr.status === 'dispatched'
                ? 'On the way. When the delivery arrives, mark it received: enter each batch and expiry there and the medicines go into the stock.'
                : 'Approved. When the delivery arrives, open each medicine and use “Receive stock” to add the batch and expiry, then mark this request received.'}
            </p>
          )}
          {!isDoctor && pr.payment?.status === 'pending' && pr.bill && (
            <p className="rounded-md bg-warning/10 px-4 py-3 text-xs text-[#B45309]">
              Received, but the bill of {formatMoney(pr.bill.total)} is not paid yet.
            </p>
          )}
        </div>
      </div>

      <Modal
        isOpen={confirm === 'ordered'}
        close={() => setConfirm(null)}
        title="Send to vendor"
        subtitle={`${pr.requestNo} · ${pr.items.length} medicine(s), ${units} units`}
        size="sm"
        footer={
          <>
            <button className="btn-outline" onClick={() => setConfirm(null)}>Cancel</button>
            <button className="btn-primary" onClick={apply} disabled={busy || !vendorId}>
              <PaperAirplaneIcon className="h-4 w-4" /> {busy ? 'Sending…' : 'Send order'}
            </button>
          </>
        }
      >
        {vendors === null ? (
          <p className="text-sm text-body">Loading vendors…</p>
        ) : vendors.length === 0 ? (
          <p className="rounded-md bg-warning/10 px-4 py-3 text-sm text-[#B45309]">
            No vendor accounts yet. Add one in User Management with the role “Vendor”.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label className="label">Vendor</label>
            {vendors.map((v) => (
              <label key={v.id} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${vendorId === v.id ? 'border-primary bg-primary-light/40' : 'border-stroke dark:border-strokedark'}`}>
                <input type="radio" name="vendor" className="accent-primary" checked={vendorId === v.id} onChange={() => setVendorId(v.id)} />
                <span>
                  <span className="block font-medium text-black dark:text-white">
                    {v.name}
                    {v.id === pr.plannedVendor?.id && <span className="badge ml-2 bg-primary/15 text-primary-dark">Suggested</span>}
                  </span>
                  <span className="block text-xs text-body">{v.email}</span>
                </span>
              </label>
            ))}
            <p className="mt-1 text-xs text-body">The vendor sees this order when they sign in, accepts it, and sends a bill when dispatching.</p>
          </div>
        )}
      </Modal>

      <ReceiveRequestDialog
        isOpen={billReceive}
        close={() => setConfirm(null)}
        pr={pr}
        onDone={setPr}
      />

      <ReceiveRequestDialog
        isOpen={stockAsk}
        close={() => setStockAsk(false)}
        pr={pr}
        onDone={setPr}
        mode="stock"
      />

      <ConfirmationModal
        isOpen={!!confirm && confirm !== 'ordered' && !billReceive}
        close={() => setConfirm(null)}
        onConfirm={apply}
        busy={busy}
        danger={confirm === 'cancelled'}
        title={confirm ? ACTION_TEXT[confirm]?.label ?? '' : ''}
        message={confirm ? ACTION_TEXT[confirm]?.message ?? '' : ''}
        confirmLabel={confirm ? ACTION_TEXT[confirm]?.label : undefined}
      />

      <ConfirmationModal
        isOpen={payAsk}
        close={() => setPayAsk(false)}
        onConfirm={pay}
        busy={busy}
        title="Mark bill paid"
        message={`Mark the bill of ${formatMoney(pr.bill?.total ?? 0)} from ${pr.vendor?.name ?? 'the vendor'} as paid?`}
        confirmLabel="Mark paid"
      />
    </>
  );
};

export default PurchaseRequestDetails;
