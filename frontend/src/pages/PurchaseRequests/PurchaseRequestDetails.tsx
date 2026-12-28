import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { CheckCircleIcon, PaperAirplaneIcon, PrinterIcon, XCircleIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import ConfirmationModal from '../../components/ConfirmationDialog/ConfirmationModal';
import EmptyState from '../../components/EmptyState';
import Logo from '../../components/Logo';
import { RequestStatusBadge } from '../../components/StatusBadge';
import Loader from '../../common/Loader';
import useStore from '../../store/store';
import { REQUEST_STATUS } from '../../constants';
import { getPurchaseRequest, setPurchaseRequestStatus } from '../../services/purchaseRequests';
import { formatDate, formatDateTime } from '../../utils/common';
import type { PurchaseRequest, PurchaseRequestLine, PurchaseRequestStatus } from '../../types';

const ACTIONS: Record<PurchaseRequestStatus, PurchaseRequestStatus[]> = {
  pending: ['ordered', 'cancelled'],
  ordered: ['received', 'cancelled'],
  received: [],
  cancelled: [],
};

const ACTION_TEXT: Partial<Record<PurchaseRequestStatus, { label: string; message: string }>> = {
  ordered: { label: 'Mark as ordered', message: 'Mark this purchase request as ordered from the supplier(s)?' },
  received: {
    label: 'Mark as received',
    message:
      'Mark this purchase request as received? Stock is not added automatically: enter each delivery with “Receive stock” on the medicine (batch and expiry).',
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

  const apply = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    const res = await setPurchaseRequestStatus(pr.id, confirm);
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
  const units = pr.items.reduce((n, l) => n + l.quantity, 0);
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
            {!isDoctor &&
              ACTIONS[pr.status].map((s) => (
                <button
                  key={s}
                  className={s === 'cancelled' ? 'btn-outline text-danger' : 'btn-primary'}
                  onClick={() => setConfirm(s)}
                >
                  {s === 'ordered' && <PaperAirplaneIcon className="h-4 w-4" />}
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
              <p className="mt-3 text-xs text-body">Purchase request</p>
            </div>
            <div className="text-right text-sm">
              <p className="text-lg font-bold text-black dark:text-white">{pr.requestNo}</p>
              <p className="text-body">{formatDateTime(pr.createdAt)}</p>
              <p className="mt-1"><RequestStatusBadge status={pr.status} /></p>
            </div>
          </div>
          <p className="mt-4 text-sm">
            <span className="text-body">Doctor:</span> <span className="font-medium text-black dark:text-white">{pr.doctor.name}</span>
            <span className="text-body"> · sales {formatDate(pr.period.from)} – {formatDate(pr.period.to)}</span>
          </p>
          {pr.note && <p className="mt-1 text-sm"><span className="text-body">Note:</span> {pr.note}</p>}

          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b border-stroke text-left text-xs uppercase text-bodydark2 dark:border-strokedark">
                <th className="py-2">Medicine</th>
                <th className="py-2">Formula</th>
                <th className="py-2 text-right">Sold</th>
                <th className="py-2 text-right">To buy</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(groups).map(([company, lines]) => (
                <Fragment key={company}>
                  <tr className="bg-gray-2 dark:bg-meta-4">
                    <td colSpan={4} className="px-2 py-2 text-xs font-semibold uppercase text-black dark:text-white">
                      {company} · {lines.length} item(s)
                    </td>
                  </tr>
                  {lines.map((l) => (
                    <tr key={l.medicineId} className="border-b border-stroke dark:border-strokedark">
                      <td className="py-2.5">
                        {isDoctor ? (
                          <span className="font-medium text-black dark:text-white">
                            {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                          </span>
                        ) : (
                          <Link to={`/medicines/${l.medicineId}`} className="font-medium text-black hover:text-primary dark:text-white">
                            {[l.medicineName, l.strength, l.dosageForm].filter(Boolean).join(' ')}
                          </Link>
                        )}
                      </td>
                      <td className="py-2.5 text-body">{l.formula}</td>
                      <td className="py-2.5 text-right text-body">{l.soldQty || '—'}</td>
                      <td className="py-2.5 text-right font-medium text-black dark:text-white">{l.quantity}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-right text-sm text-body">
            {pr.items.length} medicine(s) · <span className="font-semibold text-black dark:text-white">{units} units</span>
          </p>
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
          {!isDoctor && pr.status === 'ordered' && (
            <p className="rounded-md bg-meta-5/10 px-4 py-3 text-xs text-meta-5">
              When the delivery arrives, open each medicine and use “Receive stock” to add the batch and expiry, then mark this request received.
            </p>
          )}
        </div>
      </div>

      <ConfirmationModal
        isOpen={!!confirm}
        close={() => setConfirm(null)}
        onConfirm={apply}
        busy={busy}
        danger={confirm === 'cancelled'}
        title={confirm ? ACTION_TEXT[confirm]?.label ?? '' : ''}
        message={confirm ? ACTION_TEXT[confirm]?.message ?? '' : ''}
        confirmLabel={confirm ? ACTION_TEXT[confirm]?.label : undefined}
      />
    </>
  );
};

export default PurchaseRequestDetails;
