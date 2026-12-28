import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { ChevronRightIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import GlobalTable from '../../components/Tables/GlobalTable';
import Loader from '../../common/Loader';
import { RequestStatusBadge } from '../../components/StatusBadge';
import useDebounce from '../../hooks/useDebounce';
import useStore from '../../store/store';
import { REQUEST_STATUS } from '../../constants';
import { getPurchaseRequests, getRequestDoctors } from '../../services/purchaseRequests';
import { formatDate, formatDateTime } from '../../utils/common';
import type { DoctorRequestSummary, PurchaseRequest, PurchaseRequestStatus } from '../../types';

const TABS: { value: PurchaseRequestStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  ...(Object.keys(REQUEST_STATUS) as PurchaseRequestStatus[]).map((s) => ({ value: s, label: REQUEST_STATUS[s].label })),
];

// Staff: pick a doctor to see their sales and make a purchase request; below,
// every purchase request. Doctors: the requests made for them (read only).
const PurchaseRequests = () => {
  const navigate = useNavigate();
  const isDoctor = useStore((s) => s.userDetails?.role) === 'doctor';
  const [doctors, setDoctors] = useState<DoctorRequestSummary[] | null>(null);
  const [status, setStatus] = useState<PurchaseRequestStatus | ''>('');
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [rows, setRows] = useState<PurchaseRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isDoctor) return;
    getRequestDoctors().then((res) => {
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setDoctors(res.data);
    });
  }, [isDoctor]);

  useEffect(() => {
    setLoading(true);
    getPurchaseRequests({ status, search: debounced }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [status, debounced]);

  const columns: TableColumn<PurchaseRequest>[] = [
    {
      name: 'Request',
      sortable: true,
      selector: (r) => r.requestNo,
      cell: (r) => <span className="font-medium text-primary">{r.requestNo}</span>,
    },
    ...(isDoctor ? [] : [{ name: 'Doctor', sortable: true, selector: (r: PurchaseRequest) => r.doctor.name }]),
    {
      name: 'Sales period',
      grow: 1.4,
      selector: (r) => r.period.from,
      format: (r) => `${formatDate(r.period.from)} – ${formatDate(r.period.to)}`,
    },
    {
      name: 'Medicines',
      grow: 2,
      cell: (r) => (
        <span className="truncate py-2" title={r.items.map((i) => i.medicineName).join(', ')}>
          {r.items.length} · {r.items.slice(0, 3).map((i) => i.medicineName).join(', ')}
          {r.items.length > 3 ? '…' : ''}
        </span>
      ),
    },
    { name: 'Units', right: true, selector: (r) => r.items.reduce((n, i) => n + i.quantity, 0) },
    { name: 'Created', sortable: true, grow: 1.3, selector: (r) => r.createdAt, format: (r) => formatDateTime(r.createdAt) },
    { name: 'Status', sortable: true, selector: (r) => r.status, cell: (r) => <RequestStatusBadge status={r.status} /> },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Purchase Requests"
        subtitle={
          isDoctor
            ? 'Medicines the pharmacy is buying again based on your prescriptions'
            : 'Choose a doctor to see their sales and create a purchase request'
        }
      />

      {!isDoctor && (
        <div className="card mb-6">
          <div className="card-header">
            <h3 className="card-title">Doctors</h3>
            <span className="text-sm text-body">Sales shown are for last month</span>
          </div>
          {!doctors ? (
            <Loader fullScreen={false} />
          ) : doctors.length === 0 ? (
            <EmptyState text="No active doctors. Add doctors in User Management." />
          ) : (
            <ul className="divide-y divide-stroke dark:divide-strokedark">
              {doctors.map((d) => (
                <li key={d.doctor.id}>
                  <button
                    className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-gray-2 focus:bg-gray-2 focus:outline-none dark:hover:bg-meta-4 dark:focus:bg-meta-4"
                    onClick={() => navigate(`/purchase-requests/doctor/${d.doctor.id}`)}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-light text-sm font-semibold text-primary-dark">
                      {d.doctor.name.replace(/^Dr\.?\s*/i, '').split(' ').map((s) => s[0]).slice(0, 2).join('').toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-black dark:text-white">{d.doctor.name}</span>
                      <span className="block text-sm text-body">
                        {d.lastMonth.sales > 0
                          ? `Last month: ${d.lastMonth.medicines} medicine(s) · ${d.lastMonth.units} unit(s) · ${d.lastMonth.sales} sale(s)`
                          : 'No sales last month'}
                      </span>
                    </span>
                    <span className="hidden text-right text-sm sm:block">
                      {d.openRequests > 0 ? (
                        <span className="badge bg-warning/15 text-[#B45309]">{d.openRequests} open request(s)</span>
                      ) : (
                        <span className="text-body">No open requests</span>
                      )}
                      {d.lastRequest && (
                        <span className="mt-1 block text-xs text-body">
                          Last: {d.lastRequest.requestNo} · {formatDate(d.lastRequest.at)}
                        </span>
                      )}
                    </span>
                    <ChevronRightIcon className="h-5 w-5 shrink-0 text-bodydark2" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="card">
        <div className="card-header flex-wrap">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="card-title mr-2">{isDoctor ? 'My purchase requests' : 'All purchase requests'}</h3>
            {TABS.map((t) => (
              <button
                key={t.value}
                className={status === t.value ? 'btn-primary btn-sm' : 'btn-outline btn-sm'}
                onClick={() => setStatus(t.value)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-72">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input
              className="input pl-9"
              placeholder={isDoctor ? 'Request no. or medicine…' : 'Request no., doctor or medicine…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            onRowClicked={(r) =>
              navigate(`/purchase-requests/${r.id}`, { state: { from: { to: '/purchase-requests', label: 'Purchase Requests' } } })
            }
            emptyText="No purchase requests"
          />
        </div>
      </div>
    </>
  );
};

export default PurchaseRequests;
