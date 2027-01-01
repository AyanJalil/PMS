import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { ArrowDownTrayIcon, MagnifyingGlassIcon, PencilSquareIcon, PlusIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import { StockBadge } from '../../components/StatusBadge';
import MedicineDialog from './MedicineDialog';
import ReceiveStockDialog from './ReceiveStockDialog';
import useDebounce from '../../hooks/useDebounce';
import { getMedicines, MedicineFilter, MedicineSearchField } from '../../services/medicines';
import { daysUntil, formatDate, formatMoney, hasBox, packText } from '../../utils/common';
import { NEAR_EXPIRY_DAYS } from '../../constants';
import type { Medicine } from '../../types';

const FILTERS: { key: MedicineFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'low', label: 'Low stock' },
  { key: 'out', label: 'Out of stock' },
  { key: 'near_expiry', label: 'Near expiry' },
  { key: 'expired', label: 'Has expired stock' },
];

const Medicines = () => {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('filter') as MedicineFilter) || 'all';
  const [search, setSearch] = useState('');
  const [field, setField] = useState<MedicineSearchField>('any');
  const debounced = useDebounce(search, 250);
  const [rows, setRows] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ open: boolean; medicine: Medicine | null }>({ open: false, medicine: null });
  const [receiving, setReceiving] = useState<Medicine | null>(null);

  const load = async () => {
    setLoading(true);
    const res = await getMedicines({ search: debounced, filter, field });
    setLoading(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    setRows(res.data);
  };

  useEffect(() => {
    load();
  }, [debounced, filter, field]);

  const columns: TableColumn<Medicine>[] = [
    {
      name: 'Medicine',
      grow: 2,
      sortable: true,
      selector: (m) => m.name,
      cell: (m) => (
        <div className="py-2">
          <p className="font-medium text-black dark:text-white">{m.name} {m.strength}</p>
          <p className="text-xs text-body">{[m.dosageForm, m.brandName].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { name: 'Company', sortable: true, selector: (m) => m.company },
    { name: 'Formula', grow: 2, selector: (m) => m.formula, wrap: true },
    { name: 'Cost', right: true, sortable: true, selector: (m) => m.purchaseCost, format: (m) => formatMoney(m.purchaseCost) },
    {
      name: 'Sale price',
      right: true,
      sortable: true,
      selector: (m) => m.salePrice,
      cell: (m) => (
        <div className="py-2 text-right">
          <p>{formatMoney(m.salePrice)}</p>
          {hasBox(m) && m.boxPrice != null && (
            <p className="text-xs text-body">
              Box of {m.packSize}: {formatMoney(m.boxPrice)}
            </p>
          )}
        </div>
      ),
    },
    {
      name: 'Available',
      sortable: true,
      selector: (m) => m.availableQty,
      cell: (m) => (
        <div className="flex flex-col gap-1 py-2">
          <StockBadge availableQty={m.availableQty} isLowStock={m.isLowStock} />
          {hasBox(m) && m.availableQty >= m.packSize! && (
            <span className="text-xs text-body">{packText(m.availableQty, m.packSize)}</span>
          )}
          {m.expiredQty > 0 && <span className="text-xs text-danger">{m.expiredQty} expired</span>}
        </div>
      ),
    },
    {
      name: 'Nearest expiry',
      sortable: true,
      selector: (m) => m.nearestExpiry ?? '9999',
      cell: (m) =>
        m.nearestExpiry ? (
          <span className={daysUntil(m.nearestExpiry) <= NEAR_EXPIRY_DAYS ? 'font-medium text-[#B45309]' : ''}>
            {formatDate(m.nearestExpiry)}
          </span>
        ) : (
          <span className="text-bodydark2">—</span>
        ),
    },
    {
      name: '',
      right: true,
      width: '190px',
      cell: (m) => (
        <div className="flex gap-2">
          <button
            className="btn-outline btn-sm"
            onClick={(e) => {
              e.stopPropagation();
              setReceiving(m);
            }}
          >
            <ArrowDownTrayIcon className="h-4 w-4" /> Receive
          </button>
          <button
            className="btn-outline btn-sm"
            aria-label="Edit"
            onClick={(e) => {
              e.stopPropagation();
              setEditing({ open: true, medicine: m });
            }}
          >
            <PencilSquareIcon className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Medicine Inventory"
        subtitle="Medicines, prices, batches and stock levels"
        actions={
          <button className="btn-primary" onClick={() => setEditing({ open: true, medicine: null })}>
            <PlusIcon className="h-4 w-4" /> Add medicine
          </button>
        }
      />

      <div className="card">
        <div className="card-header">
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setParams(f.key === 'all' ? {} : { filter: f.key })}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                  filter === f.key ? 'bg-primary text-white' : 'bg-gray-2 text-body hover:bg-gray dark:bg-meta-4'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex w-full gap-2 md:w-auto">
            <select className="input w-auto" value={field} onChange={(e) => setField(e.target.value as MedicineSearchField)}>
              <option value="any">All fields</option>
              <option value="name">Name</option>
              <option value="company">Company</option>
              <option value="formula">Formula</option>
            </select>
            <div className="relative flex-1 md:w-72">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
              <input className="input pl-9" placeholder="Search medicines…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            onRowClicked={(m) => navigate(`/medicines/${m.id}`)}
            emptyText="No medicines match"
          />
        </div>
      </div>

      <MedicineDialog
        isOpen={editing.open}
        medicine={editing.medicine}
        close={() => setEditing({ open: false, medicine: null })}
        onSaved={() => {
          setEditing({ open: false, medicine: null });
          load();
        }}
      />
      <ReceiveStockDialog
        isOpen={!!receiving}
        medicine={receiving}
        close={() => setReceiving(null)}
        onSaved={() => {
          setReceiving(null);
          load();
        }}
      />
    </>
  );
};

export default Medicines;
