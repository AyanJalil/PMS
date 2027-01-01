import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { ArrowDownTrayIcon, PencilSquareIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import { StockBadge } from '../../components/StatusBadge';
import Loader from '../../common/Loader';
import MedicineDialog from './MedicineDialog';
import ReceiveStockDialog from './ReceiveStockDialog';
import { getMedicine, getStockMovements } from '../../services/medicines';
import { daysUntil, formatDate, formatDateTime, formatMoney, hasBox, packText } from '../../utils/common';
import { NEAR_EXPIRY_DAYS } from '../../constants';
import type { Medicine, StockMovement } from '../../types';

const batchStatus = (expiryDate: string, qty: number) => {
  if (qty === 0) return <span className="badge bg-gray text-body">Empty</span>;
  const days = daysUntil(expiryDate);
  if (days < 0) return <span className="badge bg-danger/15 text-danger">Expired</span>;
  if (days <= NEAR_EXPIRY_DAYS) return <span className="badge bg-warning/15 text-[#B45309]">Expires in {days}d</span>;
  return <span className="badge bg-success/15 text-success">OK</span>;
};

const REASON = { opening: 'Opening stock', receipt: 'Stock received', sale: 'Sold', return: 'Customer return' };

const MedicineDetails = () => {
  const { id = '' } = useParams();
  const [medicine, setMedicine] = useState<Medicine | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);

  const load = async () => {
    const [m, mv] = await Promise.all([getMedicine(id), getStockMovements(id)]);
    if (!m.success) {
      setNotFound(true);
      toast.error(m.message);
      return;
    }
    setMedicine(m.data);
    if (mv.success) setMovements(mv.data);
  };

  useEffect(() => {
    load();
  }, [id]);

  if (notFound) return <EmptyState text="Medicine not found" />;
  if (!medicine) return <Loader fullScreen={false} />;

  const batches = [...medicine.batches].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

  return (
    <>
      <Breadcrumb
        back={{ to: '/medicines', label: 'Medicine Inventory' }}
        pageName={`${medicine.name} ${medicine.strength ?? ''}`}
        subtitle={`${medicine.formula} · ${medicine.company}`}
        actions={
          <>
            <button className="btn-outline" onClick={() => setEditOpen(true)}>
              <PencilSquareIcon className="h-4 w-4" /> Edit / update price
            </button>
            <button className="btn-primary" onClick={() => setReceiveOpen(true)}>
              <ArrowDownTrayIcon className="h-4 w-4" /> Receive stock
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="card p-5">
          <h3 className="card-title mb-4">Details</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <dt className="text-body">Brand name</dt><dd className="text-black dark:text-white">{medicine.brandName || '—'}</dd>
            <dt className="text-body">Dosage form</dt><dd className="text-black dark:text-white">{medicine.dosageForm || '—'}</dd>
            <dt className="text-body">Strength</dt><dd className="text-black dark:text-white">{medicine.strength || '—'}</dd>
            <dt className="text-body">Purchase cost</dt><dd className="text-black dark:text-white">{formatMoney(medicine.purchaseCost)}</dd>
            <dt className="text-body">Sale price</dt><dd className="font-semibold text-black dark:text-white">{formatMoney(medicine.salePrice)}<span className="font-normal text-body"> / unit</span></dd>
            <dt className="text-body">Box</dt>
            <dd className="text-black dark:text-white">
              {hasBox(medicine) ? (
                <>
                  {medicine.packSize} units · <span className="font-semibold">{formatMoney(medicine.boxPrice ?? 0)}</span>
                  <span className="block text-xs text-body">
                    {medicine.packPrice != null ? 'Box price set by admin' : 'Units × sale price'}
                  </span>
                </>
              ) : (
                <span className="text-body">Sold in units only</span>
              )}
            </dd>
            <dt className="text-body">Minimum stock</dt><dd className="text-black dark:text-white">{medicine.minStock}</dd>
          </dl>
        </div>
        <div className="card p-5">
          <h3 className="card-title mb-4">Stock</h3>
          <div className="mb-4">
            <StockBadge availableQty={medicine.availableQty} isLowStock={medicine.isLowStock} />
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <dt className="text-body">Available to sell</dt><dd className="text-xl font-bold text-black dark:text-white">
              {medicine.availableQty}
              {hasBox(medicine) && medicine.availableQty >= medicine.packSize! && (
                <span className="block text-xs font-normal text-body">{packText(medicine.availableQty, medicine.packSize)}</span>
              )}
            </dd>
            <dt className="text-body">Near expiry</dt><dd className="text-[#B45309]">{medicine.nearExpiryQty}</dd>
            <dt className="text-body">Expired (not sellable)</dt><dd className="text-danger">{medicine.expiredQty}</dd>
            <dt className="text-body">Nearest expiry</dt><dd className="text-black dark:text-white">{formatDate(medicine.nearestExpiry)}</dd>
          </dl>
        </div>
        <div className="card">
          <div className="card-header"><h3 className="card-title">Price history</h3></div>
          <div className="max-h-56 overflow-y-auto">
            <table className="table-simple">
              <thead className="sticky top-0"><tr><th>Date</th><th className="text-right">Cost</th><th className="text-right">Price</th>{hasBox(medicine) && <th className="text-right">Box</th>}</tr></thead>
              <tbody>
                {[...medicine.priceHistory].reverse().map((p, i) => (
                  <tr key={i}>
                    <td>{formatDate(p.changedAt)}<span className="block text-xs text-body">{p.changedBy}</span></td>
                    <td className="text-right">{formatMoney(p.purchaseCost)}</td>
                    <td className="text-right font-medium">{formatMoney(p.salePrice)}</td>
                    {hasBox(medicine) && <td className="text-right">{p.packPrice != null ? formatMoney(p.packPrice) : '—'}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card mt-6">
        <div className="card-header">
          <h3 className="card-title">Batches</h3>
          <span className="text-xs text-body">Sales use the batch that expires first. Expired batches are never sold.</span>
        </div>
        {batches.length === 0 ? (
          <EmptyState text="No stock received yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-simple">
              <thead><tr><th>Batch</th><th>Expiry</th><th>Status</th><th className="text-right">Qty left</th><th className="text-right">Cost / unit</th><th>Received</th></tr></thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="font-medium text-black dark:text-white">{b.batchNo}</td>
                    <td>{formatDate(b.expiryDate)}</td>
                    <td>{batchStatus(b.expiryDate, b.quantity)}</td>
                    <td className="text-right font-medium">
                      {b.quantity}
                      {hasBox(medicine) && b.quantity >= medicine.packSize! && (
                        <span className="block text-xs font-normal text-body">{packText(b.quantity, medicine.packSize)}</span>
                      )}
                    </td>
                    <td className="text-right">{formatMoney(b.purchaseCost)}</td>
                    <td>{formatDate(b.receivedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card mt-6">
        <div className="card-header">
          <h3 className="card-title">Stock movements</h3>
          <span className="text-xs text-body">Every deduction links to its invoice.</span>
        </div>
        {movements.length === 0 ? (
          <EmptyState text="No movements" />
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="table-simple">
              <thead className="sticky top-0"><tr><th>Date</th><th>Type</th><th>Batch</th><th className="text-right">Change</th><th>Reference</th><th>By</th></tr></thead>
              <tbody>
                {movements.map((mv) => (
                  <tr key={mv.id}>
                    <td>{formatDateTime(mv.at)}</td>
                    <td>{REASON[mv.reason]}</td>
                    <td>{mv.batchNo}</td>
                    <td className={`text-right font-medium ${mv.change < 0 ? 'text-danger' : 'text-success'}`}>
                      {mv.change > 0 ? `+${mv.change}` : mv.change}
                    </td>
                    <td>
                      {mv.refId ? (
                        <Link to={`/invoice/${mv.refId}`} className="text-primary hover:underline">{mv.refNo}</Link>
                      ) : (
                        mv.note || '—'
                      )}
                    </td>
                    <td>{mv.by.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <MedicineDialog
        isOpen={editOpen}
        medicine={medicine}
        close={() => setEditOpen(false)}
        onSaved={() => {
          setEditOpen(false);
          load();
        }}
      />
      <ReceiveStockDialog
        isOpen={receiveOpen}
        medicine={medicine}
        close={() => setReceiveOpen(false)}
        onSaved={() => {
          setReceiveOpen(false);
          load();
        }}
      />
    </>
  );
};

export default MedicineDetails;
