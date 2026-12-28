import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ReactApexChart from 'react-apexcharts';
import type { ApexOptions } from 'apexcharts';
import { format, parseISO } from 'date-fns';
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
import { getDashboardSummary } from '../../services/dashboard';
import { formatDate, formatMoney, todayISO } from '../../utils/common';
import type { DashboardSummary, ExpiryAlert } from '../../types';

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
  const navigate = useNavigate();
  const [date, setDate] = useState(todayISO());
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getDashboardSummary(date).then((res) => {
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
  }, [date]);

  if (!data) return <Loader fullScreen={false} />;

  const isToday = date === todayISO();
  const dayLabel = isToday ? "Today's" : format(parseISO(date), 'dd MMM');

  const chartOptions: ApexOptions = {
    chart: { type: 'bar', toolbar: { show: false }, fontFamily: 'Inter, sans-serif' },
    colors: ['#0E9F6E'],
    plotOptions: { bar: { borderRadius: 4, columnWidth: '45%' } },
    dataLabels: { enabled: false },
    grid: { borderColor: '#E2E8F0', strokeDashArray: 4 },
    xaxis: {
      categories: data.last7Days.map((d) => format(parseISO(d.date), 'EEE dd')),
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    yaxis: { labels: { formatter: (v) => `Rs ${Math.round(v).toLocaleString()}` } },
    tooltip: {
      y: {
        formatter: (v, opts) =>
          `${formatMoney(v)} · ${data.last7Days[opts?.dataPointIndex ?? 0]?.count ?? 0} sale(s)`,
      },
    },
  };

  return (
    <>
      <Breadcrumb
        pageName="Dashboard"
        subtitle="Daily sales, stock and expiry overview"
        actions={
          <>
            <input
              type="date"
              className="input w-auto"
              value={date}
              max={todayISO()}
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
            <Link to="/sales/new" className="btn-primary">New sale</Link>
          </>
        }
      />

      <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 ${loading ? 'opacity-60' : ''}`}>
        <CardDataStats
          title={`${dayLabel} sales`}
          total={formatMoney(data.salesTotal)}
          hint={`${data.salesCount} completed sale(s)`}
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
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="card xl:col-span-3">
          <div className="card-header">
            <h3 className="card-title">Sales on {formatDate(date)}</h3>
            <span className="text-sm text-body">{data.salesCount} invoice(s) · {formatMoney(data.salesTotal)}</span>
          </div>
          {data.sales.length === 0 ? (
            <EmptyState text="No sales on this day" />
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <table className="table-simple">
                <thead className="sticky top-0">
                  <tr>
                    <th>Invoice</th>
                    <th>Patient</th>
                    <th>Time</th>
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
                      <td>{format(parseISO(s.createdAt), 'hh:mm a')}</td>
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
            <h3 className="card-title">Last 7 days</h3>
          </div>
          <div className="p-3">
            <ReactApexChart
              type="bar"
              height={300}
              options={chartOptions}
              series={[{ name: 'Sales', data: data.last7Days.map((d) => d.total) }]}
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
