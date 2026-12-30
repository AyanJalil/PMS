import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ReactApexChart from 'react-apexcharts';
import type { ApexOptions } from 'apexcharts';
import { format, parseISO, subDays, subMonths } from 'date-fns';
import { toast } from 'react-toastify';
import {
  BanknotesIcon,
  BeakerIcon,
  ClipboardDocumentListIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import CardDataStats from '../../components/CardDataStats';
import EmptyState from '../../components/EmptyState';
import Loader from '../../common/Loader';
import useStore from '../../store/store';
import { getDashboardSummary } from '../../services/dashboard';
import { formatDate, formatMoney, todayISO } from '../../utils/common';
import type { DashboardSummary, ExpiryAlert } from '../../types';

type Preset = 'today' | 'week' | 'month' | 'quarter' | 'custom';

const PRESETS: { key: Preset; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Last week' },
  { key: 'month', label: 'Last month' },
  { key: 'quarter', label: '3 months' },
  { key: 'custom', label: 'Range' },
];

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

// Each preset ends today and counts today in: last week is the last 7 days.
const presetRange = (p: Exclude<Preset, 'custom'>): [string, string] => {
  const now = new Date();
  if (p === 'week') return [ymd(subDays(now, 6)), ymd(now)];
  if (p === 'month') return [ymd(subDays(subMonths(now, 1), -1)), ymd(now)];
  if (p === 'quarter') return [ymd(subDays(subMonths(now, 3), -1)), ymd(now)];
  return [ymd(now), ymd(now)];
};

const shortDay = (d: string) => format(parseISO(d), 'dd MMM');
const rangeText = (from: string, to: string) =>
  from === to
    ? formatDate(from)
    : from.slice(0, 4) === to.slice(0, 4)
      ? `${shortDay(from)} – ${formatDate(to)}`
      : `${formatDate(from)} – ${formatDate(to)}`;

const ExpiryTable = ({ rows, expired }: { rows: ExpiryAlert[]; expired?: boolean }) =>
  rows.length === 0 ? (
    <EmptyState text={expired ? 'No expired stock' : 'Nothing expiring soon'} />
  ) : (
    <div className="max-h-80 overflow-y-auto">
      <table className="table-simple">
        <thead className="sticky top-0">
          <tr>
            <th>Medicine</th>
            <th>Batch</th>
            <th>Expiry</th>
            <th className="text-right">Qty</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.medicineId}-${r.batchNo}`}>
              <td>
                <Link to={`/medicines/${r.medicineId}`} className="font-medium text-black hover:text-primary dark:text-white">
                  {r.medicineName}
                </Link>
                <span className="block text-xs text-body">{r.company}</span>
              </td>
              <td>{r.batchNo}</td>
              <td>
                {formatDate(r.expiryDate)}
                <span className={`block text-xs ${expired ? 'text-danger' : 'text-[#B45309]'}`}>
                  {expired ? `${Math.abs(r.daysLeft)} day(s) ago` : `in ${r.daysLeft} day(s)`}
                </span>
              </td>
              <td className="text-right font-medium">{r.quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

const Dashboard = () => {
  const isAdmin = useStore((s) => s.userDetails?.role) === 'admin';
  const navigate = useNavigate();
  const [preset, setPreset] = useState<Preset>('today');
  const [[from, to], setRange] = useState<[string, string]>(() => presetRange('today'));
  // The custom range being typed; applied once both ends are valid.
  const [draft, setDraft] = useState<[string, string]>([from, to]);
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getDashboardSummary(from, to).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setData(res.data);
    });
    return () => {
      alive = false;
    };
  }, [from, to]);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p === 'custom') {
      setDraft([from, to]);
      return;
    }
    setRange(presetRange(p));
  };

  const editDraft = (i: 0 | 1, value: string) => {
    const next: [string, string] = i === 0 ? [value, draft[1]] : [draft[0], value];
    setDraft(next);
    const [a, b] = next;
    if (a && b && a <= b) setRange([a, b]);
  };

  if (!data) return <Loader fullScreen={false} />;

  const oneDay = from === to;
  const isToday = oneDay && to === todayISO();
  const periodName =
    preset === 'week' ? 'Last week' : preset === 'month' ? 'Last month' : preset === 'quarter' ? 'Last 3 months' : null;
  const salesTitle = isToday
    ? "Today's sales"
    : oneDay
      ? `Sales on ${shortDay(to)}`
      : periodName
        ? `Sales · ${periodName.toLowerCase()}`
        : 'Sales in range';
  const trend = data.trend ?? data.last7Days;
  const unit = data.trendUnit ?? 'day';
  const chartTitle = oneDay
    ? isToday
      ? 'Last 7 days'
      : `7 days to ${shortDay(to)}`
    : unit === 'month'
      ? 'Sales by month'
      : unit === 'week'
        ? 'Sales by week'
        : 'Sales by day';
  const bucketLabel = (d: (typeof trend)[number]) =>
    unit === 'month' ? format(parseISO(d.date), 'MMM yy') : trend.length <= 7 ? format(parseISO(d.date), 'EEE dd') : shortDay(d.date);
  const bucketRange = (d: (typeof trend)[number]) => (d.to && d.to !== d.date ? rangeText(d.date, d.to) : formatDate(d.date));

  const chartOptions: ApexOptions = {
    chart: { type: 'bar', toolbar: { show: false }, fontFamily: 'Inter, sans-serif' },
    colors: ['#0E9F6E'],
    plotOptions: { bar: { borderRadius: 4, columnWidth: '45%' } },
    dataLabels: { enabled: false },
    grid: { borderColor: '#E2E8F0', strokeDashArray: 4 },
    xaxis: {
      categories: trend.map(bucketLabel),
      axisBorder: { show: false },
      axisTicks: { show: false },
      labels: { rotate: -45, hideOverlappingLabels: true },
      tickAmount: trend.length > 16 ? 10 : undefined,
    },
    yaxis: { labels: { formatter: (v) => `Rs ${Math.round(v).toLocaleString()}` } },
    tooltip: {
      x: { formatter: (_v, opts) => bucketRange(trend[opts?.dataPointIndex ?? 0] ?? trend[0]) },
      y: {
        formatter: (v, opts) => `${formatMoney(v)} · ${trend[opts?.dataPointIndex ?? 0]?.count ?? 0} sale(s)`,
      },
    },
  };

  return (
    <>
      <Breadcrumb
        pageName="Dashboard"
        subtitle={`Sales for ${rangeText(from, to)} · stock and expiry as of today`}
        actions={
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex overflow-hidden rounded-md border border-stroke bg-white dark:border-strokedark dark:bg-boxdark" role="group" aria-label="Sales period">
                {PRESETS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={preset === p.key}
                    onClick={() => choose(p.key)}
                    className={`border-r border-stroke px-3 py-2 text-sm font-medium last:border-r-0 dark:border-strokedark ${
                      preset === p.key ? 'bg-primary text-white' : 'text-body hover:bg-gray dark:hover:bg-meta-4'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              {preset === 'custom' && (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    aria-label="From"
                    className="input w-auto"
                    value={draft[0]}
                    max={draft[1] || todayISO()}
                    onChange={(e) => editDraft(0, e.target.value)}
                  />
                  <span className="text-body">–</span>
                  <input
                    type="date"
                    aria-label="To"
                    className="input w-auto"
                    value={draft[1]}
                    min={draft[0]}
                    max={todayISO()}
                    onChange={(e) => editDraft(1, e.target.value)}
                  />
                </div>
              )}
            </div>
            <Link to="/sales/new" className="btn-primary">New sale</Link>
          </>
        }
      />

      <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 ${isAdmin ? 'xl:grid-cols-4' : 'xl:grid-cols-3'} ${loading ? 'opacity-60' : ''}`}>
        <CardDataStats
          title={salesTitle}
          total={formatMoney(data.salesTotal - (data.returnsTotal ?? 0))}
          hint={
            data.returnsCount
              ? `${data.salesCount} sale(s) · ${formatMoney(data.returnsTotal)} refunded on ${data.returnsCount} return(s)`
              : `${data.salesCount} completed sale(s)`
          }
          icon={<BanknotesIcon className="h-6 w-6" />}
        />
        <CardDataStats
          title="Medicines in stock"
          total={`${data.inStockMedicines} / ${data.totalMedicines}`}
          hint={`${data.totalUnits.toLocaleString()} units · stock value ${formatMoney(data.stockValue)}`}
          icon={<BeakerIcon className="h-6 w-6" />}
          tone="info"
        />
        <CardDataStats
          title="Low stock"
          total={data.lowStock.length}
          hint={`${data.outOfStockMedicines} out of stock`}
          icon={<ExclamationTriangleIcon className="h-6 w-6" />}
          tone="warning"
        />
        {isAdmin && (
          <CardDataStats
            title="Pending work"
            total={data.pendingRequests + data.orderedRequests}
            hint={
              <>
                <Link to="/purchase-requests" className="hover:text-primary">{data.pendingRequests} purchase request(s) to order</Link>
                {' · '}
                <Link to="/purchase-requests" className="hover:text-primary">{data.orderedRequests} awaiting delivery</Link>
              </>
            }
            icon={<ClipboardDocumentListIcon className="h-6 w-6" />}
            tone="danger"
          />
        )}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="card xl:col-span-3">
          <div className="card-header">
            <h3 className="card-title">{oneDay ? `Sales on ${formatDate(to)}` : `Sales · ${rangeText(from, to)}`}</h3>
            <span className="text-sm text-body">{data.salesCount} invoice(s) · {formatMoney(data.salesTotal)}</span>
          </div>
          {data.salesLimited && (
            <p className="border-b border-stroke px-4 py-2 text-xs text-body dark:border-strokedark">
              Showing the newest {data.sales.length} of {data.salesCount}.{' '}
              <Link to="/sales" className="text-primary">See them all in Sales &amp; Invoices</Link>
            </p>
          )}
          {data.sales.length === 0 ? (
            <EmptyState text={oneDay ? 'No sales on this day' : 'No sales in this period'} />
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <table className="table-simple">
                <thead className="sticky top-0">
                  <tr>
                    <th>Invoice</th>
                    <th>Patient</th>
                    <th>{oneDay ? 'Time' : 'Date'}</th>
                    <th>Type</th>
                    <th className="text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sales.map((s) => (
                    <tr
                      key={s.id}
                      className="cursor-pointer hover:bg-[#F0FDF4] dark:hover:bg-meta-4"
                      onClick={() => navigate(`/invoice/${s.id}`)}
                    >
                      <td className="font-medium text-primary">{s.invoiceNo}</td>
                      <td>{s.patient?.name ?? <span className="text-bodydark2">Walk-in</span>}</td>
                      <td className="whitespace-nowrap">
                        {oneDay ? format(parseISO(s.createdAt), 'hh:mm a') : format(parseISO(s.createdAt), 'dd MMM, hh:mm a')}
                      </td>
                      <td>
                        {s.type === 'doctor_order' ? (
                          <span className="badge bg-meta-5/10 text-meta-5">Doctor order</span>
                        ) : (
                          <span className="badge bg-gray text-body">Counter</span>
                        )}
                      </td>
                      <td className="text-right font-medium text-black dark:text-white">{formatMoney(s.grandTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card xl:col-span-2">
          <div className="card-header">
            <h3 className="card-title">{chartTitle}</h3>
          </div>
          <div className="p-3">
            <ReactApexChart
              type="bar"
              height={300}
              options={chartOptions}
              series={[{ name: 'Sales', data: trend.map((d) => d.total) }]}
            />
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Low stock</h3>
            <Link to="/medicines?filter=low" className="text-sm text-primary">View all</Link>
          </div>
          {data.lowStock.length === 0 ? (
            <EmptyState text="All medicines above minimum level" />
          ) : (
            <div className="max-h-80 overflow-y-auto">
              <table className="table-simple">
                <thead className="sticky top-0">
                  <tr>
                    <th>Medicine</th>
                    <th className="text-right">Available</th>
                    <th className="text-right">Min</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lowStock.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <Link to={`/medicines/${m.id}`} className="font-medium text-black hover:text-primary dark:text-white">
                          {m.name} {m.strength}
                        </Link>
                        <span className="block text-xs text-body">{m.company}</span>
                      </td>
                      <td className={`text-right font-medium ${m.availableQty === 0 ? 'text-danger' : 'text-[#B45309]'}`}>
                        {m.availableQty}
                      </td>
                      <td className="text-right">{m.minStock}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Expired stock</h3>
            <span className="badge bg-danger/10 text-danger">{data.expired.length} batch(es)</span>
          </div>
          <ExpiryTable rows={data.expired} expired />
        </div>
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Near expiry</h3>
            <span className="badge bg-warning/15 text-[#B45309]">{data.nearExpiry.length} batch(es)</span>
          </div>
          <ExpiryTable rows={data.nearExpiry} />
        </div>
      </div>
    </>
  );
};

export default Dashboard;
