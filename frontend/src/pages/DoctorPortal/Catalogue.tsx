import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { ClipboardDocumentListIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import { StockBadge } from '../../components/StatusBadge';
import useDebounce from '../../hooks/useDebounce';
import { getMedicines, MedicineSearchField } from '../../services/medicines';
import { formatMoney, hasBox } from '../../utils/common';
import type { Medicine } from '../../types';

const Catalogue = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [field, setField] = useState<MedicineSearchField>('any');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const debounced = useDebounce(search, 200);
  const [rows, setRows] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getMedicines({ search: debounced, field, filter: showUnavailable ? 'all' : 'available' }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [debounced, field, showUnavailable]);

  const columns: TableColumn<Medicine>[] = [
    {
      name: 'Medicine',
      grow: 2,
      sortable: true,
      selector: (m) => m.name,
      cell: (m) => (
        <div className="py-2">
          <p className="font-medium text-black dark:text-white">{m.name}</p>
          {m.brandName && <p className="text-xs text-body">{m.brandName}</p>}
        </div>
      ),
    },
    { name: 'Company', sortable: true, selector: (m) => m.company },
    { name: 'Formula', grow: 2, wrap: true, sortable: true, selector: (m) => m.formula },
    { name: 'Strength / form', selector: (m) => [m.strength, m.dosageForm].filter(Boolean).join(' · ') || '—' },
    {
      name: 'Price',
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
      cell: (m) => <StockBadge availableQty={m.availableQty} isLowStock={m.isLowStock} />,
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Medicine Catalogue"
        subtitle="Medicines currently in pharmacy stock. Quantities are the latest saved stock."
        actions={
          <button className="btn-outline" onClick={() => navigate('/orders')}>
            <ClipboardDocumentListIcon className="h-4 w-4" /> My Orders
          </button>
        }
      />
      <div className="card">
        <div className="card-header">
          <label className="flex items-center gap-2 text-sm text-body">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={showUnavailable}
              onChange={(e) => setShowUnavailable(e.target.checked)}
            />
            Also show out-of-stock medicines
          </label>
          <div className="flex w-full gap-2 md:w-auto">
            <select className="input w-auto" value={field} onChange={(e) => setField(e.target.value as MedicineSearchField)}>
              <option value="any">Name, company or formula</option>
              <option value="name">Medicine name</option>
              <option value="company">Company</option>
              <option value="formula">Formula / generic</option>
            </select>
            <div className="relative flex-1 md:w-72">
              <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
              <input className="input pl-9" autoFocus placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            emptyText={showUnavailable ? 'No medicine matches' : 'No medicine in stock matches. Tick “also show out-of-stock” or send a purchase request.'}
            pageSize={25}
          />
        </div>
      </div>
    </>
  );
};

export default Catalogue;
