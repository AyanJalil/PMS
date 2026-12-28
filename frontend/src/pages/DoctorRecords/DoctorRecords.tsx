import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { PrinterIcon, TruckIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import Loader from '../../common/Loader';
import PurchaseRequestDialog, { PurchaseRequestDraftLine } from '../../components/PurchaseRequestDialog';
import { RequestStatusBadge } from '../../components/StatusBadge';
import useStore from '../../store/store';
import { getDoctorRecord } from '../../services/doctorRecords';
import { getPurchaseRequests } from '../../services/purchaseRequests';
import { formatDate, formatDateTime, formatMoney } from '../../utils/common';
import { PERIODS, PeriodKey, periodRange } from '../../utils/periods';
import type { DoctorRecord, PurchaseRequest } from '../../types';

// A doctor's sales: one row per medicine with the total quantity sold, or
// every entry. Doctors see their own ("My Orders") without patients or
// amounts. Staff open it from Purchase Requests (/purchase-requests/doctor/:id)
// and turn the ticked medicines into a purchase request.
const DoctorRecords = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isDoctor = useStore((s) => s.userDetails?.role) === 'doctor';
  const { doctorId = '' } = useParams();
  const [period, setPeriod] = useState<PeriodKey>('last_month');
  const [range, setRange] = useState(periodRange('last_month'));
  const [tab, setTab] = useState<'summary' | 'lines'>('summary');
  const [data, setData] = useState<DoctorRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [prOpen, setPrOpen] = useState(false);
  const [requests, setRequests] = useState<PurchaseRequest[]>([]);

  useEffect(() => {
    if (range.from > range.to) return;
    setLoading(true);
    getDoctorRecord({ ...range, doctorId: isDoctor ? undefined : doctorId }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setData(res.data);
      setSelected(new Set(res.data.summary.map((r) => r.medicineId)));
    });
  }, [range.from, range.to, doctorId, isDoctor]);

  useEffect(() => {
    if (!isDoctor && doctorId)
      getPurchaseRequests({ doctorId }).then((res) => res.success && setRequests(res.data));
  }, [doctorId, isDoctor]);

  const pickPeriod = (key: Exclude<PeriodKey, 'custom'>) => {
    setPeriod(key);
    setRange(periodRange(key));
  };

  const draft: PurchaseRequestDraftLine[] = useMemo(
    () =>
      (data?.summary ?? [])
        .filter((r) => selected.has(r.medicineId))
        .map((r) => ({
          medicineId: r.medicineId,
          medicineName: r.medicineName,
          company: r.company,
          formula: r.formula,
          strength: r.strength,
          soldQty: r.quantity,
          stock: r.availableQty,
        })),
    [data, selected],
  );

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const doctorName = data?.doctor?.name ?? '';
  const periodText = data ? `${formatDate(data.from)} – ${formatDate(data.to)}` : '';
  const allSelected = !!data && data.summary.length > 0 && selected.size === data.summary.length;

  return (
    <>
      <Breadcrumb
        back={isDoctor ? undefined : { to: '/purchase-requests', label: 'Purchase Requests' }}
        pageName={isDoctor ? 'My Orders' : doctorName || 'Doctor sales'}
        subtitle={
          isDoctor
            ? 'Medicines the pharmacy supplied on your prescriptions'
            : 'Sales on this doctor’s prescriptions, one row per medicine. Tick the medicines and create a purchase request.'
        }
        actions={
          <>
            <button className="btn-outline" onClick={() => window.print()} disabled={!data}>
              <PrinterIcon className="h-4 w-4" /> Print
            </button>
            {!isDoctor && (
              <button className="btn-primary" disabled={draft.length === 0 || !data?.doctor} onClick={() => setPrOpen(true)}>
                <TruckIcon className="h-4 w-4" /> Create purchase request ({draft.length})
              </button>
            )}
          </>
        }
      />

      <div className="card no-print mb-6 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="label">Period</label>
            <div className="flex flex-wrap gap-2">
              {PERIODS.map((p) => (
                <button
                  key={p.key}
                  className={period === p.key ? 'btn-primary btn-sm' : 'btn-outline btn-sm'}
                  onClick={() => pickPeriod(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <input
              type="date"
              className="input w-auto"
              value={range.from}
              max={range.to}
              aria-label="From"
              onChange={(e) => {
                if (!e.target.value) return;
                setPeriod('custom');
                setRange((r) => ({ ...r, from: e.target.value }));
              }}
            />
            <span className="text-body">to</span>
            <input
              type="date"
              className="input w-auto"
              value={range.to}
              min={range.from}
              aria-label="To"
              onChange={(e) => {
                if (!e.target.value) return;
                setPeriod('custom');
                setRange((r) => ({ ...r, to: e.target.value }));
              }}
            />
          </div>
        </div>
      </div>

      {loading && !data ? (
        <Loader fullScreen={false} />
      ) : !data ? null : (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="card p-5">
              <p className="text-sm font-medium text-black dark:text-white">{doctorName}</p>
              <p className="mt-1 text-sm text-body">{periodText}</p>
            </div>
            <div className="card p-5">
              <p className="text-sm text-body">Medicines</p>
              <p className="mt-1 text-title-md font-bold text-black dark:text-white">{data.summary.length}</p>
            </div>
            <div className="card p-5">
              <p className="text-sm text-body">Units sold</p>
              <p className="mt-1 text-title-md font-bold text-black dark:text-white">
                {data.totalUnits}
                <span className="ml-2 text-sm font-normal text-body">in {data.salesCount} sale(s)</span>
              </p>
            </div>
          </div>

          <div className="card">
            <div className="card-header no-print">
              <div className="flex gap-2">
                <button className={tab === 'summary' ? 'btn-primary btn-sm' : 'btn-outline btn-sm'} onClick={() => setTab('summary')}>
                  By medicine
                </button>
                <button className={tab === 'lines' ? 'btn-primary btn-sm' : 'btn-outline btn-sm'} onClick={() => setTab('lines')}>
                  All entries
                </button>
              </div>
              {!isDoctor && tab === 'summary' && data.summary.length > 0 && (
                <span className="text-sm text-body">Tick the medicines to put on the purchase request</span>
              )}
            </div>
            <h3 className="print-only px-5 pt-4 text-lg font-semibold">
              {isDoctor ? 'My Orders' : 'Doctor sales'} · {doctorName} · {periodText}
            </h3>

            {data.summary.length === 0 ? (
              <EmptyState text="No medicines sold on prescription in this period" />
            ) : tab === 'summary' ? (
              <div className="overflow-x-auto">
                <table className="table-simple">
                  <thead>
                    <tr>
                      {!isDoctor && (
                        <th className="no-print w-10">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-primary"
                            aria-label="Select all"
                            checked={allSelected}
                            onChange={() =>
                              setSelected(allSelected ? new Set() : new Set(data.summary.map((r) => r.medicineId)))
                            }
                          />
                        </th>
                      )}
                      <th>Medicine</th>
                      <th>Company</th>
                      <th>Formula</th>
                      <th className="text-right">Qty sold</th>
                      <th className="text-right">Times</th>
                      <th>Last sold</th>
                      {!isDoctor && <th className="text-right">Amount</th>}
                      {!isDoctor && <th className="text-right">In stock</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.summary.map((r) => {
                      const low = r.availableQty !== undefined && r.minStock !== undefined && r.availableQty <= r.minStock;
                      return (
                        <tr key={r.medicineId}>
                          {!isDoctor && (
                            <td className="no-print">
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-primary"
                                aria-label={`Select ${r.medicineName}`}
                                checked={selected.has(r.medicineId)}
                                onChange={() => toggle(r.medicineId)}
                              />
                            </td>
                          )}
                          <td>
                            <span className="font-medium text-black dark:text-white">
                              {[r.medicineName, r.strength].filter(Boolean).join(' ')}
                            </span>
                            {r.dosageForm && <span className="block text-xs text-body">{r.dosageForm}</span>}
                          </td>
                          <td>{r.company}</td>
                          <td>{r.formula}</td>
                          <td className="text-right text-base font-semibold text-black dark:text-white">{r.quantity}</td>
                          <td className="text-right">{r.times}</td>
                          <td>{formatDate(r.lastSoldAt)}</td>
                          {!isDoctor && <td className="text-right">{formatMoney(r.amount ?? 0)}</td>}
                          {!isDoctor && (
                            <td className={`text-right ${low ? 'font-medium text-danger' : ''}`}>{r.availableQty ?? '—'}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-simple">
                  <thead>
                    <tr>
                      <th>Date</th>
                      {!isDoctor && <th>Invoice</th>}
                      <th>Medicine</th>
                      <th>Company</th>
                      <th>Formula</th>
                      <th className="text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lines.map((l, i) => (
                      <tr key={`${l.invoiceNo}-${l.medicineId}-${i}`}>
                        <td>{formatDateTime(l.createdAt)}</td>
                        {!isDoctor && (
                          <td>
                            {l.saleId ? (
                              <Link to={`/invoice/${l.saleId}`} className="font-medium text-primary hover:underline">{l.invoiceNo}</Link>
                            ) : (
                              l.invoiceNo
                            )}
                          </td>
                        )}
                        <td>
                          <span className="text-black dark:text-white">{[l.medicineName, l.strength].filter(Boolean).join(' ')}</span>
                          {l.dosageForm && <span className="block text-xs text-body">{l.dosageForm}</span>}
                        </td>
                        <td>{l.company}</td>
                        <td>{l.formula}</td>
                        <td className="text-right font-medium text-black dark:text-white">{l.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {!isDoctor && (
            <div className="card no-print mt-6">
              <div className="card-header">
                <h3 className="card-title">Purchase requests for {doctorName}</h3>
              </div>
              {requests.length === 0 ? (
                <EmptyState text="No purchase requests for this doctor yet" />
              ) : (
                <table className="table-simple">
                  <thead>
                    <tr>
                      <th>Request</th>
                      <th>Sales period</th>
                      <th className="text-right">Medicines</th>
                      <th className="text-right">Units</th>
                      <th>Created</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((r) => (
                      <tr key={r.id} className="cursor-pointer hover:bg-gray-2 dark:hover:bg-meta-4" onClick={() => navigate(`/purchase-requests/${r.id}`, { state: { from: { to: location.pathname, label: doctorName } } })}>
                        <td className="font-medium text-primary">{r.requestNo}</td>
                        <td>{formatDate(r.period.from)} – {formatDate(r.period.to)}</td>
                        <td className="text-right">{r.items.length}</td>
                        <td className="text-right">{r.items.reduce((n, i) => n + i.quantity, 0)}</td>
                        <td>{formatDateTime(r.createdAt)}</td>
                        <td><RequestStatusBadge status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </>
      )}

      {!isDoctor && data?.doctor && (
        <PurchaseRequestDialog
          isOpen={prOpen}
          close={() => setPrOpen(false)}
          doctor={data.doctor}
          period={{ from: data.from, to: data.to }}
          lines={draft}
        />
      )}
    </>
  );
};

export default DoctorRecords;
