import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import {
  BanknotesIcon,
  ClockIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  TruckIcon,
  UserPlusIcon,
} from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import CardDataStats from '../../components/CardDataStats';
import GlobalTable from '../../components/Tables/GlobalTable';
import useDebounce from '../../hooks/useDebounce';
import { getVendors } from '../../services/users';
import { formatDate, formatMoney } from '../../utils/common';
import type { VendorSummary } from '../../types';
import UserDialog from '../Users/UserDialog';

// Admin: every vendor (supplier) account in the system, with what was
// ordered from them. A row opens the vendor and their orders.
const Vendors = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [rows, setRows] = useState<VendorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<{ open: boolean; vendor: VendorSummary | null }>({ open: false, vendor: null });

  const load = async () => {
    setLoading(true);
    const res = await getVendors(debounced);
    setLoading(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    setRows(res.data);
  };

  useEffect(() => {
    load();
  }, [debounced]);

  const totals = useMemo(
    () => ({
      active: rows.filter((v) => v.isActive).length,
      open: rows.reduce((t, v) => t + v.open, 0),
      billed: rows.reduce((t, v) => t + v.billed, 0),
      unpaid: rows.reduce((t, v) => t + v.unpaid, 0),
      unpaidVendors: rows.filter((v) => v.unpaid > 0).length,
    }),
    [rows],
  );

  const columns: TableColumn<VendorSummary>[] = [
    {
      name: 'Vendor',
      grow: 2,
      sortable: true,
      selector: (v) => v.name,
      cell: (v) => (
        <div className="min-w-0 py-2">
          <span className="block truncate font-medium text-black dark:text-white">{v.name}</span>
          <span className="block truncate text-xs text-body">{v.email}</span>
        </div>
      ),
    },
    {
      name: 'Companies',
      grow: 2,
      selector: (v) => v.companies.join(', '),
      cell: (v) =>
        v.companies.length === 0 ? (
          <span className="text-xs text-body">None yet</span>
        ) : (
          <span className="flex flex-wrap gap-1 py-2" title={v.companies.join(', ')}>
            {v.companies.slice(0, 3).map((c) => (
              <span key={c} className="badge bg-gray-2 text-black dark:bg-meta-4 dark:text-white">{c}</span>
            ))}
            {v.companies.length > 3 && <span className="text-xs text-body">+{v.companies.length - 3}</span>}
          </span>
        ),
    },
    {
      name: 'Status',
      sortable: true,
      selector: (v) => (v.isActive ? 1 : 0),
      cell: (v) =>
        v.isActive ? (
          <span className="badge bg-success/15 text-success">Active</span>
        ) : (
          <span className="badge bg-danger/15 text-danger">Disabled</span>
        ),
    },
    { name: 'Orders', right: true, sortable: true, selector: (v) => v.orders },
    {
      name: 'Open',
      right: true,
      sortable: true,
      selector: (v) => v.open,
      cell: (v) =>
        v.open > 0 ? <span className="badge bg-warning/15 text-[#B45309]">{v.open}</span> : <span className="text-body">0</span>,
    },
    { name: 'Received', right: true, sortable: true, selector: (v) => v.received },
    {
      name: 'Billed',
      right: true,
      sortable: true,
      selector: (v) => v.billed,
      format: (v) => (v.billed ? formatMoney(v.billed) : '—'),
    },
    {
      name: 'Unpaid',
      right: true,
      sortable: true,
      selector: (v) => v.unpaid,
      cell: (v) =>
        v.unpaid > 0 ? <span className="font-medium text-danger">{formatMoney(v.unpaid)}</span> : <span className="text-body">—</span>,
    },
    {
      name: 'Last order',
      sortable: true,
      selector: (v) => v.lastOrderAt ?? '',
      format: (v) => (v.lastOrderAt ? formatDate(v.lastOrderAt) : 'None yet'),
    },
    {
      name: '',
      right: true,
      width: '70px',
      cell: (v) => (
        <button
          className="btn-outline btn-sm"
          aria-label={`Edit ${v.name}`}
          title="Edit"
          onClick={(e) => {
            e.stopPropagation();
            setDialog({ open: true, vendor: v });
          }}
        >
          <PencilSquareIcon className="h-4 w-4" />
        </button>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Vendors"
        subtitle="Suppliers in the system and what was ordered from them"
        actions={
          <button className="btn-primary" onClick={() => setDialog({ open: true, vendor: null })}>
            <UserPlusIcon className="h-4 w-4" /> Add vendor
          </button>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <CardDataStats
          compact
          title="Vendors"
          total={rows.length}
          hint={`${totals.active} active`}
          icon={<TruckIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="warning"
          title="Open orders"
          total={totals.open}
          hint="Sent, accepted or on the way"
          icon={<ClockIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="info"
          title="Billed"
          total={formatMoney(totals.billed)}
          hint="Bills of received orders"
          icon={<BanknotesIcon className="h-6 w-6" />}
        />
        <CardDataStats
          compact
          tone="danger"
          title="Unpaid"
          total={formatMoney(totals.unpaid)}
          hint={totals.unpaidVendors ? `Owed to ${totals.unpaidVendors} vendor(s)` : 'Nothing owed'}
          icon={<BanknotesIcon className="h-6 w-6" />}
        />
      </div>

      <div className="card">
        <div className="card-header flex-wrap">
          <h3 className="card-title">All vendors</h3>
          <div className="relative w-full md:w-80">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input
              className="input pl-9"
              placeholder="Search by name or email…"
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
            onRowClicked={(v) => navigate(`/vendors/${v.id}`)}
            emptyText={debounced ? 'No vendor matches your search' : 'No vendors yet. Add one to send orders to.'}
          />
        </div>
      </div>

      <UserDialog
        isOpen={dialog.open}
        user={dialog.vendor}
        fixedRole="vendor"
        close={() => setDialog({ open: false, vendor: null })}
        onSaved={() => {
          setDialog({ open: false, vendor: null });
          load();
        }}
      />
    </>
  );
};

export default Vendors;
