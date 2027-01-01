import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { BanknotesIcon, ClockIcon, KeyIcon, PencilSquareIcon, PlusIcon, TruckIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import CardDataStats from '../../components/CardDataStats';
import EmptyState from '../../components/EmptyState';
import GlobalTable from '../../components/Tables/GlobalTable';
import Loader from '../../common/Loader';
import { PaymentStatusBadge, RequestStatusBadge } from '../../components/StatusBadge';
import { getPurchaseRequests } from '../../services/purchaseRequests';
import { getVendors } from '../../services/users';
import { formatDate, formatDateTime, formatMoney } from '../../utils/common';
import type { PurchaseRequest, VendorSummary } from '../../types';
import UserDialog from '../Users/UserDialog';
import PasswordDialog from '../Users/PasswordDialog';
import VendorCompanies from './VendorCompanies';
import VendorMedicineTable from './VendorMedicineTable';

// One vendor: their account and every order sent to them.
const VendorDetails = () => {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [vendor, setVendor] = useState<VendorSummary | null | undefined>(undefined); // null = not found
  const [orders, setOrders] = useState<PurchaseRequest[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [passwordFor, setPasswordFor] = useState<VendorSummary | null>(null);
  const [medsKey, setMedsKey] = useState(0); // reloads the medicines after the companies change

  const load = async () => {
    const [v, o] = await Promise.all([getVendors(), getPurchaseRequests({ vendorId: id, source: 'staff' })]);
    if (!v.success) toast.error(v.message);
    else setVendor(v.data.find((x) => x.id === id) ?? null);
    if (!o.success) toast.error(o.message);
    else setOrders(o.data);
  };

  useEffect(() => {
    setVendor(undefined);
    setOrders(null);
    load();
  }, [id]);

  if (vendor === undefined) return <Loader fullScreen={false} />;
  if (vendor === null)
    return (
      <>
        <Breadcrumb pageName="Vendor" back={{ to: '/vendors', label: 'Vendors' }} />
        <EmptyState text="This vendor was not found." />
      </>
    );

  const columns: TableColumn<PurchaseRequest>[] = [
    {
      name: 'Order',
      sortable: true,
      selector: (r) => r.requestNo,
      cell: (r) => <span className="font-medium text-black dark:text-white">{r.requestNo}</span>,
    },
    { name: 'Items', right: true, sortable: true, selector: (r) => r.items.length },
    {
      name: 'Old bill',
      right: true,
      sortable: true,
      selector: (r) => r.orderBill?.total ?? 0,
      format: (r) => (r.orderBill ? formatMoney(r.orderBill.total) : '—'),
    },
    {
      name: 'Vendor bill',
      right: true,
      sortable: true,
      selector: (r) => r.bill?.total ?? 0,
      format: (r) => (r.bill ? formatMoney(r.bill.total) : '—'),
    },
    {
      name: 'Sent',
      sortable: true,
      selector: (r) => r.createdAt,
      format: (r) => formatDate(r.createdAt),
    },
    {
      name: 'Status',
      grow: 1.5,
      sortable: true,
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
      <Breadcrumb
        pageName={vendor.name}
        back={{ to: '/vendors', label: 'Vendors' }}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <span>{vendor.email}</span>
            {vendor.isActive ? (
              <span className="badge bg-success/15 text-success">Active</span>
            ) : (
              <span className="badge bg-danger/15 text-danger">Disabled</span>
            )}
            <span className="text-xs text-bodydark2">
              Added {formatDate(vendor.createdAt)}
              {vendor.createdBy && ` by ${vendor.createdBy}`} · last sign-in{' '}
              {vendor.lastLoginAt ? formatDateTime(vendor.lastLoginAt) : 'never'}
            </span>
          </span>
        }
        actions={
          <>
            <button className="btn-outline" onClick={() => setPasswordFor(vendor)}>
              <KeyIcon className="h-4 w-4" /> Password
            </button>
            <button className="btn-outline" onClick={() => setEditing(true)}>
              <PencilSquareIcon className="h-4 w-4" /> Edit
            </button>
            {vendor.isActive && (
              <Link to="/purchase-requests/new" className="btn-primary">
                <PlusIcon className="h-4 w-4" /> New order
              </Link>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <CardDataStats
          compact
          title="Orders"
          total={vendor.orders}
          hint={`${vendor.received} received`}
          icon={<TruckIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="warning"
          title="Open"
          total={vendor.open}
          hint="Sent, accepted or on the way"
          icon={<ClockIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="info"
          title="Billed"
          total={formatMoney(vendor.billed)}
          hint="Bills of received orders"
          icon={<BanknotesIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="danger"
          title="Unpaid"
          total={formatMoney(vendor.unpaid)}
          hint={vendor.unpaid > 0 ? 'Received, bill not paid yet' : 'Nothing owed'}
          icon={<BanknotesIcon className="h-6 w-6" />}
        />
      </div>

      <VendorCompanies
        vendorId={vendor.id}
        companies={vendor.companies}
        onSaved={(companies) => {
          setVendor({ ...vendor, companies });
          setMedsKey((k) => k + 1);
        }}
      />

      <div className="card mb-6">
        <div className="card-header">
          <div>
            <h3 className="card-title">Medicines from {vendor.name}</h3>
            <p className="text-xs text-body">Their price for each medicine, and whether they are picked for it on new orders.</p>
          </div>
        </div>
        <VendorMedicineTable vendorId={vendor.id} reloadKey={medsKey} />
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">Orders sent to {vendor.name}</h3>
          {orders && <span className="text-sm text-body">{orders.length} order(s)</span>}
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={orders ?? []}
            loading={orders === null}
            onRowClicked={(r) => navigate(`/purchase-requests/${r.id}`)}
            emptyText="No orders sent to this vendor yet"
          />
        </div>
      </div>

      <UserDialog
        isOpen={editing}
        user={vendor}
        fixedRole="vendor"
        close={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          load();
        }}
      />
      <PasswordDialog user={passwordFor} close={() => setPasswordFor(null)} />
    </>
  );
};

export default VendorDetails;
