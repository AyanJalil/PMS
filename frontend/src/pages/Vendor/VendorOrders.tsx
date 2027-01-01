import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import { PaymentStatusBadge, RequestStatusBadge } from '../../components/StatusBadge';
import useDebounce from '../../hooks/useDebounce';
import { getVendorOrders } from '../../services/purchaseRequests';
import { formatDateTime, formatMoney, orderUnits } from '../../utils/common';
import type { PurchaseRequestStatus, VendorOrder } from '../../types';

// Vendor portal: the orders the pharmacy sent to this vendor.
const TABS: { value: PurchaseRequestStatus | ''; label: string }[] = [
  { value: 'ordered', label: 'New' },
  { value: 'accepted', label: 'To dispatch' },
  { value: 'dispatched', label: 'Dispatched' },
  { value: 'received', label: 'Received' },
  { value: '', label: 'All' },
];

const VendorOrders = () => {
  const navigate = useNavigate();
  const [status, setStatus] = useState<PurchaseRequestStatus | ''>('ordered');
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [rows, setRows] = useState<VendorOrder[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getVendorOrders({ status, search: debounced }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [status, debounced]);

  const columns: TableColumn<VendorOrder>[] = [
    {
      name: 'Order',
      sortable: true,
      selector: (r) => r.requestNo,
      cell: (r) => <span className="font-medium text-primary">{r.requestNo}</span>,
    },
    {
      name: 'Ordered on',
      grow: 1.4,
      sortable: true,
      selector: (r) => r.orderedAt ?? r.createdAt,
      format: (r) => formatDateTime(r.orderedAt ?? r.createdAt),
    },
    {
      name: 'Companies',
      grow: 2,
      selector: (r) => [...new Set(r.items.map((i) => i.company))].join(', '),
    },
    { name: 'Medicines', right: true, selector: (r) => r.items.length },
    { name: 'Units', right: true, selector: (r) => r.items.reduce((n, i) => n + orderUnits(i), 0) },
    {
      name: 'Bill',
      right: true,
      sortable: true,
      selector: (r) => r.bill?.total ?? 0,
      format: (r) => (r.bill ? formatMoney(r.bill.total) : '—'),
    },
    {
      name: 'Status',
      grow: 1.3,
      selector: (r) => r.status,
      cell: (r) => (
        <span className="flex flex-wrap gap-1 py-2">
          <RequestStatusBadge status={r.status} />
          {r.payment && <PaymentStatusBadge status={r.payment.status} />}
        </span>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb pageName="Orders" subtitle="Medicines the pharmacy has ordered from you. Open one to accept it, then dispatch it with your bill." />
      <div className="card">
        <div className="card-header">
          <div className="flex flex-wrap gap-2">
            {TABS.map((t) => (
              <button
                key={t.label}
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
              placeholder="Order no., medicine or company…"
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
            onRowClicked={(r) => navigate(`/vendor-orders/${r.id}`)}
            emptyText={status === 'ordered' ? 'No new orders' : status === 'accepted' ? 'No orders waiting to be dispatched' : 'No orders'}
          />
        </div>
      </div>
    </>
  );
};

export default VendorOrders;
