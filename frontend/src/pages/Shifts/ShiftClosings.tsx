import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { format, subDays } from 'date-fns';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import Modal from '../../components/Dialog/Modal';
import ShiftReport, { differenceText } from '../../components/ShiftReport';
import { SHIFT, cashSalesOf } from '../../constants';
import { getDrawerHistory } from '../../services/drawer';
import { formatDateTime, formatMoney, todayISO } from '../../utils/common';
import useStore from '../../store/store';
import type { DrawerSession } from '../../types';

// Every shift with its closing: who worked it, the cash it should have had and
// the cash counted. Click a row to see and print the closing record.

const PRESETS = [
  { key: 'today', label: 'Today', days: 0 },
  { key: '7', label: 'Last 7 days', days: 6 },
  { key: '30', label: 'Last 30 days', days: 29 },
];

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

const ShiftClosings = () => {
  const isAdmin = useStore((s) => s.userDetails?.role) === 'admin';
  const [from, setFrom] = useState(ymd(subDays(new Date(), 6)));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<DrawerSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<DrawerSession | null>(null);

  useEffect(() => {
    if (from > to) return;
    setLoading(true);
    getDrawerHistory({ from, to }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [from, to]);

  const closed = rows.filter((r) => r.status === 'closed');
  const short = closed.reduce((s, r) => s + Math.min(0, r.difference ?? 0), 0);
  const over = closed.reduce((s, r) => s + Math.max(0, r.difference ?? 0), 0);

  const columns: TableColumn<DrawerSession>[] = [
    {
      name: 'Shift',
      grow: 1.4,
      sortable: true,
      selector: (r) => r.openedAt,
      cell: (r) => (
        <div className="py-2">
          <span className={`badge ${SHIFT[r.shift].className}`}>
            {SHIFT[r.shift].label}
          </span>
          <span className="mt-1 block text-xs text-body">
            {formatDateTime(r.openedAt)}
          </span>
        </div>
      ),
    },
    { name: 'Pharmacist', sortable: true, selector: (r) => r.openedBy.name },
    {
      name: 'Closed',
      grow: 1.3,
      selector: (r) => r.closedAt ?? '',
      cell: (r) =>
        r.status === 'open' ? (
          <span className="badge bg-success/15 text-success">Open now</span>
        ) : (
          <span className="text-xs">
            {formatDateTime(r.closedAt)}
            {r.closedBy && r.closedBy.id !== r.openedBy.id ? (
              <span className="block text-body">by {r.closedBy.name}</span>
            ) : null}
          </span>
        ),
    },
    {
      name: 'Opening',
      right: true,
      selector: (r) => r.openingCash,
      format: (r) => formatMoney(r.openingCash),
    },
    {
      name: 'Sales',
      right: true,
      selector: (r) => r.summary.salesTotal,
      cell: (r) => (
        <span className="text-right">
          <span className="block">
            {formatMoney(r.summary.salesTotal)} ({r.summary.salesCount})
          </span>
          {cashSalesOf(r.summary) !== r.summary.salesTotal && (
            <span className="block text-xs text-body">
              Cash {formatMoney(cashSalesOf(r.summary))}
            </span>
          )}
        </span>
      ),
    },
    {
      name: 'Refunds',
      right: true,
      selector: (r) => r.summary.refundsTotal,
      format: (r) => formatMoney(r.summary.refundsTotal),
    },
    {
      name: 'In / out',
      right: true,
      selector: (r) => r.summary.cashIn - r.summary.cashOut,
      format: (r) =>
        `+${formatMoney(r.summary.cashIn)} / −${formatMoney(r.summary.cashOut)}`,
    },
    {
      name: 'Expected',
      right: true,
      selector: (r) => r.summary.expectedCash,
      format: (r) => formatMoney(r.summary.expectedCash),
    },
    {
      name: 'Counted',
      right: true,
      selector: (r) => r.countedCash ?? -1,
      format: (r) => (r.countedCash != null ? formatMoney(r.countedCash) : '—'),
    },
    {
      name: 'Difference',
      right: true,
      sortable: true,
      selector: (r) => r.difference ?? 0,
      cell: (r) =>
        r.status === 'open' ? (
          <span className="text-bodydark2">—</span>
        ) : (
          <span
            className={`font-medium ${r.difference === 0 ? 'text-success' : 'text-danger'}`}
          >
            {differenceText(r.difference)}
          </span>
        ),
    },
  ];

  return (
    <>
      {view &&
        createPortal(
          <div className="print-only">
            <ShiftReport session={view} />
          </div>,
          document.body,
        )}
      <div className="no-print">
        <Breadcrumb
          pageName="Shift Closings"
          subtitle="Every shift, its cash drawer and its closing count"
        />

        <div
          className={`mb-6 grid grid-cols-1 gap-4 ${isAdmin ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}
        >
          {/* The admin sees the count in the table below. */}
          {!isAdmin && (
            <div className="card p-5">
              <p className="text-sm text-body">Shifts closed</p>
              <p className="mt-1 text-title-md font-bold text-black dark:text-white">
                {closed.length}
              </p>
            </div>
          )}
          <div className="card p-5">
            <p className="text-sm text-body">Cash short</p>
            <p className="mt-1 text-title-md font-bold text-danger">
              {formatMoney(-short)}
            </p>
          </div>
          <div className="card p-5">
            <p className="text-sm text-body">Cash over</p>
            <p className="mt-1 text-title-md font-bold text-black dark:text-white">
              {formatMoney(over)}
            </p>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {PRESETS.map((p) => {
                const f = ymd(subDays(new Date(), p.days));
                const on = from === f && to === todayISO();
                return (
                  <button
                    key={p.key}
                    className={on ? 'btn-primary btn-sm' : 'btn-outline btn-sm'}
                    onClick={() => {
                      setFrom(f);
                      setTo(todayISO());
                    }}
                  >
                    {p.label}
                  </button>
                );
              })}
              <input
                type="date"
                className="input w-auto"
                value={from}
                max={to}
                onChange={(e) => e.target.value && setFrom(e.target.value)}
              />
              <span className="text-body">to</span>
              <input
                type="date"
                className="input w-auto"
                value={to}
                min={from}
                max={todayISO()}
                onChange={(e) => e.target.value && setTo(e.target.value)}
              />
            </div>
          </div>
          <div className="p-2">
            <GlobalTable
              columns={columns}
              data={rows}
              loading={loading && rows.length === 0}
              onRowClicked={(r) => setView(r)}
              emptyText="No shifts in this period"
            />
          </div>
        </div>
      </div>

      <Modal
        isOpen={!!view}
        close={() => setView(null)}
        title={view ? `${SHIFT[view.shift].label} · ${view.openedBy.name}` : ''}
        subtitle={view ? formatDateTime(view.openedAt) : undefined}
        size="md"
      >
        {view && (
          <div className="flex flex-col gap-5">
            <ShiftReport session={view} />
            <div className="flex justify-center gap-3">
              <button className="btn-outline" onClick={() => setView(null)}>
                Close
              </button>
              <button className="btn-primary" onClick={() => window.print()}>
                Print
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};

export default ShiftClosings;
