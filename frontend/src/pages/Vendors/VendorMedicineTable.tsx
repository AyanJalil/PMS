import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { MagnifyingGlassIcon, StarIcon as StarOutline } from '@heroicons/react/24/outline';
import { StarIcon } from '@heroicons/react/24/solid';
import GlobalTable from '../../components/Tables/GlobalTable';
import SelectMenu from '../../components/SelectMenu';
import { REASON_LABEL, priceText } from '../../components/VendorPicker';
import { getVendorMedicines, setVendorDefault, setVendorPrices } from '../../services/vendors';
import { formatMoney } from '../../utils/common';
import type { VendorMedicineRow, VendorOption } from '../../types';

// Medicines with the vendors who supply them: each vendor's price, the
// default, and the vendor a new purchase request picks. Prices are typed per
// box on a medicine with a box size, and kept per unit.
//
// vendorId: one vendor's medicines only (their own page).

type Flat = { id: string; row: VendorMedicineRow; option: VendorOption | null };

const round2 = (n: number) => Math.round(n * 100) / 100;
const sizeOf = (m: VendorMedicineRow['medicine']) => (m.packSize >= 2 ? m.packSize : 1);
const medLabel = (m: VendorMedicineRow['medicine']) => [m.name, m.strength].filter(Boolean).join(' ');

const PriceInput = ({ row, option, onSave }: { row: VendorMedicineRow; option: VendorOption; onSave: (perUnit: number | null) => void }) => {
  const size = sizeOf(row.medicine);
  const shown = option.price == null ? '' : String(round2(option.price * size));
  const [value, setValue] = useState(shown);
  useEffect(() => setValue(shown), [shown]);
  const commit = () => {
    const v = value.trim();
    if (v === shown) return;
    if (v === '') return onSave(null);
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) {
      toast.error('The price must be more than 0');
      setValue(shown);
      return;
    }
    onSave(Math.round((n / size) * 10000) / 10000);
  };
  return (
    <div className="flex items-center gap-1.5 py-1" onClick={(e) => e.stopPropagation()}>
      <input
        type="number"
        min={0}
        step="0.01"
        className="input w-24 px-2 py-1 text-right"
        value={value}
        placeholder="—"
        aria-label={`${option.name}'s price for ${row.medicine.name} per ${size > 1 ? 'box' : 'unit'}`}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setValue(shown);
        }}
      />
      <span className="text-xs text-body">/{size > 1 ? 'box' : 'unit'}</span>
    </div>
  );
};

interface Props {
  vendorId?: string;
  reloadKey?: number; // change it to load again (e.g. after the vendor's companies changed)
}

const VendorMedicineTable = ({ vendorId, reloadKey = 0 }: Props) => {
  const [rows, setRows] = useState<VendorMedicineRow[] | null>(null);
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('');
  const [vendor, setVendor] = useState(''); // '' all, '_none' no vendor, else an id
  const [pickedOnly, setPickedOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const res = await getVendorMedicines(vendorId ? { vendorId } : {});
    if (!res.success) {
      toast.error(res.message);
      setRows([]);
      return;
    }
    setRows(res.data);
  };
  useEffect(() => {
    setRows(null);
    load();
  }, [vendorId, reloadKey]);

  const companies = useMemo(() => [...new Set((rows ?? []).map((r) => r.medicine.company))].sort(), [rows]);
  const vendorNames = useMemo(() => {
    const m = new Map<string, string>();
    (rows ?? []).forEach((r) => r.options.forEach((o) => m.set(o.vendorId, o.name)));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  // One row per medicine and vendor; a medicine no vendor supplies gets one row.
  const flat = useMemo<Flat[]>(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? [])
      .filter((r) => !company || r.medicine.company === company)
      .filter((r) => !q || [r.medicine.name, r.medicine.company, r.medicine.formula].some((s) => s.toLowerCase().includes(q)))
      .flatMap((r): Flat[] => {
        if (r.options.length === 0) return vendorId ? [] : [{ id: `${r.medicine.id}:none`, row: r, option: null }];
        return r.options
          .filter((o) => !vendorId || o.vendorId === vendorId)
          .filter((o) => !pickedOnly || o.vendorId === r.chosen.vendorId)
          .map((o) => ({ id: `${r.medicine.id}:${o.vendorId}`, row: r, option: o }));
      })
      .filter((f) => !vendor || (vendor === '_none' ? !f.option : f.option?.vendorId === vendor));
  }, [rows, search, company, vendor, pickedOnly, vendorId]);

  const savePrice = async (f: Flat, price: number | null) => {
    if (!f.option || busy) return;
    setBusy(true);
    const res = await setVendorPrices(f.option.vendorId, [{ medicineId: f.row.medicine.id, price }]);
    setBusy(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(price == null ? `Price cleared for ${f.row.medicine.name}` : `${f.option.name}: ${f.row.medicine.name} at ${priceText(price, sizeOf(f.row.medicine))}`);
    load();
  };
  const toggleDefault = async (f: Flat) => {
    if (!f.option || busy) return;
    setBusy(true);
    const res = await setVendorDefault(f.option.vendorId, f.row.medicine.id, !f.option.isDefault);
    setBusy(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Saved');
    load();
  };

  const columns: TableColumn<Flat>[] = [
    {
      name: 'Medicine',
      grow: 2,
      sortable: true,
      selector: (f) => f.row.medicine.name,
      cell: (f) => (
        <div className="min-w-0 py-2">
          <span className="block truncate font-medium text-black dark:text-white">
            {medLabel(f.row.medicine)} <span className="font-normal text-body">{f.row.medicine.dosageForm}</span>
          </span>
          <span className="block truncate text-xs text-body">{f.row.medicine.formula}</span>
        </div>
      ),
    },
    { name: 'Company', sortable: true, selector: (f) => f.row.medicine.company },
    ...(!vendorId
      ? [
          {
            name: 'Vendor',
            grow: 1.5,
            minWidth: '190px',
            sortable: true,
            selector: (f: Flat) => f.option?.name ?? '',
            cell: (f: Flat) =>
              f.option ? (
                <div className="min-w-0 py-2">
                  <span className="block truncate font-medium text-black dark:text-white">{f.option.name}</span>
                  {!f.option.suppliesCompany && <span className="block text-xs text-body">price only, not their company</span>}
                </div>
              ) : (
                <span className="text-sm text-danger">No vendor supplies it</span>
              ),
          },
        ]
      : []),
    {
      name: 'Price',
      width: '170px',
      cell: (f) => (f.option ? <PriceInput row={f.row} option={f.option} onSave={(p) => savePrice(f, p)} /> : <span className="text-body">—</span>),
    },
    {
      name: 'Picked for orders',
      grow: 1.5,
      sortable: true,
      selector: (f) => (f.option && f.option.vendorId === f.row.chosen.vendorId ? 0 : 1),
      cell: (f) => {
        if (!f.option) return <span className="text-xs text-body">Add the company to a vendor</span>;
        const picked = f.option.vendorId === f.row.chosen.vendorId;
        const isLowest = f.option.price != null && f.option.price === f.row.lowest;
        const other = f.row.options.find((o) => o.vendorId === f.row.chosen.vendorId);
        return (
          <div className="flex flex-wrap items-center gap-1 py-2">
            {picked ? (
              <span className="badge bg-success/15 text-success">✓ {f.row.chosen.reason ? REASON_LABEL[f.row.chosen.reason] : 'Picked'}</span>
            ) : (
              other && (
                <span className="text-xs text-body">
                  {other.name}
                  {other.price != null ? ` · ${formatMoney(other.price * sizeOf(f.row.medicine))}` : ''}
                </span>
              )
            )}
            {isLowest && f.row.options.filter((o) => o.price != null).length > 1 && !(picked && f.row.chosen.reason === 'lowest') && (
              <span className="badge bg-meta-5/15 text-meta-5">Lowest</span>
            )}
          </div>
        );
      },
    },
    {
      name: 'Default',
      width: '90px',
      center: true,
      cell: (f) =>
        f.option ? (
          <button
            type="button"
            className={f.option.isDefault ? 'text-warning' : 'text-bodydark2 hover:text-warning'}
            aria-pressed={f.option.isDefault}
            aria-label={`${f.option.isDefault ? 'Unmark' : 'Mark'} ${f.option.name} as default for ${f.row.medicine.name}`}
            title={f.option.isDefault ? 'Default vendor: picked whatever the price' : 'Make default: always pick this vendor'}
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              toggleDefault(f);
            }}
          >
            {f.option.isDefault ? <StarIcon className="h-5 w-5" /> : <StarOutline className="h-5 w-5" />}
          </button>
        ) : null,
    },
  ];

  const noVendorCount = (rows ?? []).filter((r) => r.options.length === 0).length;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 border-b border-stroke px-5 py-3 dark:border-strokedark">
        <div className="relative w-full sm:w-64">
          <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
          <input className="input pl-9" placeholder="Search medicine, company, formula…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {!vendorId && (
          <SelectMenu
            className="w-full sm:w-52"
            aria-label="Vendor"
            value={vendor}
            onChange={setVendor}
            options={[
              { value: '', label: 'All vendors' },
              ...vendorNames.map(([id, name]) => ({ value: id, label: name })),
              { value: '_none', label: `No vendor (${noVendorCount})` },
            ]}
          />
        )}
        <SelectMenu
          className="w-full sm:w-48"
          aria-label="Company"
          value={company}
          onChange={setCompany}
          options={[{ value: '', label: 'All companies' }, ...companies.map((c) => ({ value: c, label: c }))]}
        />
        {!vendorId && (
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={pickedOnly} onChange={(e) => setPickedOnly(e.target.checked)} />
            Only the vendor picked
          </label>
        )}
      </div>
      <div className="p-2">
        <GlobalTable
          columns={columns}
          data={flat}
          loading={rows === null}
          pageSize={25}
          emptyText={
            vendorId
              ? 'No medicines yet: add the companies this vendor supplies, or a price'
              : 'No medicines match'
          }
        />
      </div>
      <p className="px-5 pb-4 text-xs text-body">
        The star marks the default vendor of a medicine: new purchase requests always pick it. Without one, the lowest
        price wins. Prices update by themselves from each vendor's bill when their order is received.
      </p>
    </div>
  );
};

export default VendorMedicineTable;
