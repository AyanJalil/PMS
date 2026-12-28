import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { format, startOfMonth, subDays, subMonths, endOfMonth } from 'date-fns';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import useDebounce from '../../hooks/useDebounce';
import { getMedicineSales } from '../../services/sales';
import { formatDate, formatMoney, todayISO } from '../../utils/common';
import type { MedicineSalesReport, MedicineSalesRow } from '../../types';

// What was sold, medicine by medicine: company, quantity, what it cost the
// pharmacy, what it sold for, profit and margin. No dates or invoices.

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
const PRESETS = [
  { key: 'today', label: 'Today', range: () => ({ from: todayISO(), to: todayISO() }) },
  { key: 'this_month', label: 'This month', range: () => ({ from: ymd(startOfMonth(new Date())), to: todayISO() }) },
  {
    key: 'last_month',
    label: 'Last month',
    range: () => {
      const prev = subMonths(new Date(), 1);
      return { from: ymd(startOfMonth(prev)), to: ymd(endOfMonth(prev)) };
    },
  },
  { key: 'last_90', label: 'Last 3 months', range: () => ({ from: ymd(subDays(new Date(), 89)), to: todayISO() }) },
] as const;

const tone = (profit: number) => (profit < 0 ? 'text-meta-1' : profit === 0 ? 'text-body' : 'text-meta-3');
const pct = (n: number) => `${n.toFixed(1)}%`;

const MedicineSales = () => {
  const [preset, setPreset] = useState<string>('today');
  const [range, setRange] = useState<{ from: string; to: string }>(PRESETS[0].range());
  const [company, setCompany] = useState('');
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [data, setData] = useState<MedicineSalesReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    getMedicineSales({ ...range, company, search: debounced }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setData(res.data);
    });
  }, [range, company, debounced]);

  const setDate = (key: 'from' | 'to', value: string) => {
    if (!value) return;
    setPreset('custom');
    setRange((r) => ({ ...r, [key]: value }));
  };

  const columns: TableColumn<MedicineSalesRow>[] = [
    {
      name: 'Medicine',
      grow: 2,
      sortable: true,
      selector: (r) => r.medicineName,
      cell: (r) => (
        <div className="py-2">
          <div className="font-medium text-black dark:text-white">
            {r.medicineName} {r.strength && <span className="font-normal text-bodydark2">{r.strength}</span>}
          </div>
          <div className="text-xs text-bodydark2">
            {r.formula}
            {r.dosageForm && ` · ${r.dosageForm}`}
          </div>
        </div>
      ),
    },
    { name: 'Company', grow: 1.3, sortable: true, selector: (r) => r.company },
    {
      name: 'Qty sold',
      right: true,
      sortable: true,
      selector: (r) => r.quantity,
      cell: (r) => <span className="font-semibold text-black dark:text-white">{r.quantity}</span>,
    },
    { name: 'Unit cost', right: true, sortable: true, selector: (r) => r.unitCost, format: (r) => formatMoney(r.unitCost) },
    { name: 'Unit price', right: true, sortable: true, selector: (r) => r.unitPrice, format: (r) => formatMoney(r.unitPrice) },
    { name: 'Original cost', right: true, sortable: true, selector: (r) => r.costTotal, format: (r) => formatMoney(r.costTotal) },
    {
      name: 'Sale',
      right: true,
      sortable: true,
      selector: (r) => r.saleTotal,
      cell: (r) => <span className="text-black dark:text-white">{formatMoney(r.saleTotal)}</span>,
    },
    {
      name: 'Profit',
      right: true,
      sortable: true,
      selector: (r) => r.profit,
      cell: (r) => <span className={`font-medium ${tone(r.profit)}`}>{formatMoney(r.profit)}</span>,
    },
    {
      name: 'Margin',
      right: true,
      sortable: true,
      width: '100px',
      selector: (r) => r.margin,
      cell: (r) => <span className={`font-medium ${tone(r.profit)}`}>{pct(r.margin)}</span>,
    },
  ];

  const t = data?.totals;
  const cards = t
    ? [
        { label: 'Units sold', value: String(t.quantity), cls: 'text-black dark:text-white' },
        { label: 'Original cost', value: formatMoney(t.costTotal), cls: 'text-black dark:text-white' },
        { label: 'Sale', value: formatMoney(t.saleTotal), cls: 'text-black dark:text-white' },
        { label: 'Profit', value: formatMoney(t.profit), cls: tone(t.profit) },
        { label: 'Margin', value: pct(t.margin), cls: tone(t.profit) },
      ]
    : [];

  return (
    <>
      <Breadcrumb
        pageName="Medicine Sales"
        subtitle="Every medicine sold in the period, with its company, quantity, original cost, profit and margin"
      />

      <div className="card mb-6 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="label">Period</label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.key}
                  className={preset === p.key ? 'btn-primary btn-sm' : 'btn-outline btn-sm'}
                  onClick={() => {
                    setPreset(p.key);
                    setRange(p.range());
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <input type="date" className="input w-auto" aria-label="From" value={range.from} max={range.to} onChange={(e) => setDate('from', e.target.value)} />
            <span className="text-body">to</span>
            <input type="date" className="input w-auto" aria-label="To" value={range.to} min={range.from} max={todayISO()} onChange={(e) => setDate('to', e.target.value)} />
          </div>
          <select className="input w-auto" aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)}>
            <option value="">All companies</option>
            {/* Keep the chosen company listed even when it sold nothing in a new period. */}
            {[...new Set([...(data?.companies ?? []), ...(company ? [company] : [])])].sort().map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <div className="relative w-full md:ml-auto md:w-72">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input className="input pl-9" placeholder="Medicine, company or formula…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
      </div>

      {t && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
          {cards.map((c) => (
            <div key={c.label} className="card p-4">
              <p className="text-xs uppercase text-bodydark2">{c.label}</p>
              <p className={`mt-1 text-lg font-semibold ${c.cls}`}>{c.value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <div className="text-sm text-body">
            {data ? (
              <>
                {data.rows.length} medicine(s) from {data.salesCount} sale(s) · {formatDate(data.from)}
                {data.to !== data.from && ` – ${formatDate(data.to)}`}
              </>
            ) : (
              ' '
            )}
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={data?.rows ?? []}
            loading={loading && !data}
            pageSize={25}
            emptyText="No medicines sold in this period"
          />
          {data?.costEstimated && (
            <p className="px-4 pb-3 pt-1 text-xs text-bodydark2">
              Some sales were made before costs were recorded; their cost uses the batch's current purchase cost.
            </p>
          )}
        </div>
      </div>
    </>
  );
};

export default MedicineSales;
