import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { ChevronRightIcon, MagnifyingGlassIcon, PlusIcon, TagIcon, TruckIcon, UserIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import GlobalTable from '../../components/Tables/GlobalTable';
import Loader from '../../common/Loader';
import { PaymentStatusBadge, RequestStatusBadge } from '../../components/StatusBadge';
import useDebounce from '../../hooks/useDebounce';
import useStore from '../../store/store';
import { REQUEST_FLOW, REQUEST_STATUS } from '../../constants';
import { getPurchaseRequests, getRequestDoctors } from '../../services/purchaseRequests';
import { formatDate, formatDateTime, formatMoney, orderUnits } from '../../utils/common';
import type { DoctorRequestSummary, PurchaseRequest, PurchaseRequestSource, PurchaseRequestStatus } from '../../types';

// '' = all; 'unpaid' = received vendor orders whose bill is not paid yet.
type Tab = PurchaseRequestStatus | '' | 'unpaid';

const tabsFor = (source: PurchaseRequestSource | null): { value: Tab; label: string }[] => [
  { value: '', label: 'All' },
  ...(source
    ? REQUEST_FLOW[source]
    : (['pending', 'approved', 'ordered', 'accepted', 'dispatched', 'received', 'cancelled'] as PurchaseRequestStatus[])
  ).map((s) => ({ value: s, label: REQUEST_STATUS[s].label })),
  ...(source === 'staff' ? [{ value: 'unpaid' as Tab, label: 'Payment pending' }] : []),
];

const SOURCES: { value: PurchaseRequestSource; label: string; hint: string; Icon: typeof TruckIcon }[] = [
  { value: 'staff', label: 'Vendor orders', hint: 'Made by you (by hand or from doctor sales), sent to a vendor', Icon: TruckIcon },
  { value: 'doctor', label: 'Doctor requests', hint: 'Made by doctors, handled by you (no vendor or bill)', Icon: UserIcon },
];

// Staff: pick a doctor to see their sales and make a purchase request; below,
// every purchase request. Doctors: the requests made for them (read only).
const PurchaseRequests = () => {
  const navigate = useNavigate();
  const isDoctor = useStore((s) => s.userDetails?.role) === 'doctor';
  const [doctors, setDoctors] = useState<DoctorRequestSummary[] | null>(null);
  const [source, setSource] = useState<PurchaseRequestSource>('staff');
  const [status, setStatus] = useState<Tab>('');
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
    let alive = true;
    getPurchaseRequests({
      source: isDoctor ? undefined : source,
      status: status === 'unpaid' ? 'received' : status,
      payment: status === 'unpaid' ? 'pending' : '',
      search: debounced,
    }).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
    return () => {
      alive = false;
    };
  }, [source, status, debounced, isDoctor]);

  const pickSource = (s: PurchaseRequestSource) => {
    if (s === source) return;
    setRows([]);
    setStatus('');
    setSource(s);
  };
  const vendorTab = !isDoctor && source === 'staff';

  const columns: TableColumn<PurchaseRequest>[] = [
    {
      name: 'Request',
      sortable: true,
      selector: (r) => r.requestNo,
      cell: (r) => <span className="font-medium text-primary">{r.requestNo}</span>,
    },
    ...(isDoctor
      ? [
          {
            name: 'Sales period',
            grow: 1.4,
            selector: (r: PurchaseRequest) => r.period?.from ?? '',
            format: (r: PurchaseRequest) => (r.period ? `${formatDate(r.period.from)} – ${formatDate(r.period.to)}` : '—'),
          },
        ]
      : [
          {
            name: 'Doctor',
            grow: 1.4,
            sortable: true,
            selector: (r: PurchaseRequest) => r.doctor?.name ?? '',
            cell: (r: PurchaseRequest) =>
              r.doctor && r.period ? (
                <span className="py-2">
                  <span className="block font-medium text-black dark:text-white">{r.doctor.name}</span>
                  <span className="block text-xs text-body">
                    {formatDate(r.period.from, 'dd MMM')} – {formatDate(r.period.to, 'dd MMM yy')}
                  </span>
                </span>
              ) : (
                <span className="badge bg-gray text-body">By hand</span>
              ),
          },
        ]),
    {
      name: 'Medicines',
      grow: 1.6,
      cell: (r) => (
        <span className="truncate py-2" title={r.items.map((i) => i.medicineName).join(', ')}>
          {r.items.length} · {r.items.slice(0, 3).map((i) => i.medicineName).join(', ')}
          {r.items.length > 3 ? '…' : ''}
        </span>
      ),
    },
    { name: 'Units', right: true, selector: (r) => r.items.reduce((n, i) => n + orderUnits(i), 0) },
    ...(vendorTab
      ? [
          {
            name: 'Vendor',
            sortable: true,
            selector: (r: PurchaseRequest) => r.vendor?.name ?? '',
            cell: (r: PurchaseRequest) => <span className="truncate" title={r.vendor?.name}>{r.vendor?.name ?? '—'}</span>,
          },
          {
            name: 'Bill',
            right: true,
            sortable: true,
            selector: (r: PurchaseRequest) => r.bill?.total ?? 0,
            format: (r: PurchaseRequest) => (r.bill ? formatMoney(r.bill.total) : '—'),
          },
        ]
      : []),
    {
      name: 'Created',
      sortable: true,
      selector: (r) => r.createdAt,
      format: (r) => (vendorTab ? formatDate(r.createdAt) : formatDateTime(r.createdAt)),
    },
    {
      name: 'Status',
      sortable: true,
      grow: 1.5,
      selector: (r) => r.status,
      cell: (r) => (
        <span className="flex flex-wrap gap-1 py-2">
          <RequestStatusBadge status={r.status} />
          {vendorTab && r.payment && <PaymentStatusBadge status={r.payment.status} />}
        </span>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Purchase Requests"
        subtitle={
          isDoctor
            ? 'Medicines the pharmacy is buying again based on your prescriptions'
            : source === 'staff'
              ? 'Make a vendor order by hand, or choose a doctor to order from their sales'
              : 'Purchase requests doctors made themselves'
        }
        actions={
          isDoctor ? (
            <Link to="/orders" className="btn-primary">
              <PlusIcon className="h-4 w-4" /> New purchase request
            </Link>
          ) : (
            <span className="flex flex-wrap gap-3">
              <Link to="/vendor-medicines" className="btn-outline">
                <TagIcon className="h-4 w-4" /> Vendor medicines
              </Link>
              <Link to="/purchase-requests/new" className="btn-primary">
                <PlusIcon className="h-4 w-4" /> New vendor order
              </Link>
            </span>
          )
        }
      />

      {!isDoctor && (
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2" role="tablist" aria-label="Kind of purchase request">
          {SOURCES.map(({ value, label, hint, Icon }) => (
            <button
              key={value}
              role="tab"
              aria-selected={source === value}
              onClick={() => pickSource(value)}
              className={`flex items-center gap-3 rounded-lg border-2 bg-white p-4 text-left dark:bg-boxdark ${
                source === value ? 'border-primary' : 'border-stroke hover:border-primary/40 dark:border-strokedark'
              }`}
            >
              <span className={`flex h-10 w-10 items-center justify-center rounded-full ${source === value ? 'bg-primary text-white' : 'bg-gray-2 text-body dark:bg-meta-4'}`}>
                <Icon className="h-5 w-5" />
              </span>
              <span>
                <span className="block font-semibold text-black dark:text-white">{label}</span>
                <span className="block text-xs text-body">{hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {vendorTab && (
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
            <h3 className="card-title mr-2">
              {isDoctor ? 'My purchase requests' : source === 'staff' ? 'Vendor orders' : 'Doctor requests'}
            </h3>
            {tabsFor(isDoctor ? null : source).map((t) => (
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
