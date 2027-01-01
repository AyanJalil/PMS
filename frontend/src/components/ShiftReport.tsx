import Logo from './Logo';
import { COUNTER, SHIFT, cashSalesOf, counterOf, nonCashOf } from '../constants';
import { formatDateTime, formatMoney, shiftDays } from '../utils/common';
import type { DrawerSession } from '../types';

// The shift closing record, on screen and printed.
const Line = ({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) => (
  <div
    className={`flex justify-between py-1 ${strong ? 'border-t-2 border-black pt-2 text-base font-bold dark:border-white' : 'text-sm'}`}
  >
    <span>{label}</span>
    <span className="tabular-nums">{value}</span>
  </div>
);

export const differenceText = (d?: number) =>
  d == null
    ? '—'
    : d === 0
      ? 'Matches'
      : d < 0
        ? `Short ${formatMoney(-d)}`
        : `Over ${formatMoney(d)}`;

const ShiftReport = ({ session: s }: { session: DrawerSession }) => (
  <div className="print-sheet mx-auto max-w-md text-black dark:text-white">
    <div className="flex items-start justify-between gap-4 border-b border-stroke pb-4 dark:border-strokedark">
      <div>
        <Logo />
        <p className="mt-2 text-xs text-body">Shift closing</p>
      </div>
      <div className="text-right text-sm">
        <p className="text-lg font-bold">{SHIFT[s.shift].label}</p>
        <p className="text-body">{COUNTER[counterOf(s)].label}</p>
        <p className="text-body">{s.openedBy.name}</p>
      </div>
    </div>

    <div className="border-b border-stroke py-3 text-sm dark:border-strokedark">
      <Line label="Shift date" value={shiftDays(s.openedAt, s.closedAt)} />
      <Line label="Started" value={formatDateTime(s.openedAt)} />
      <Line
        label="Closed"
        value={
          s.closedAt
            ? `${formatDateTime(s.closedAt)} · ${s.closedBy?.name}`
            : 'Still open'
        }
      />
    </div>

    {counterOf(s) === 'bill' ? (
      <div className="py-3">
        <Line label="Bills sent" value={String(s.summary.billsCount ?? 0)} />
        <Line label="Paid at the cash counter" value={String(s.summary.billsPaid ?? 0)} />
        <Line label="Still waiting" value={String(s.summary.billsPending ?? 0)} />
        <Line label="Cancelled" value={String(s.summary.billsCancelled ?? 0)} />
        <Line label="Bills total" value={formatMoney(s.summary.billsTotal ?? 0)} strong />
      </div>
    ) : (
    <div className="py-3">
      <Line label="Opening cash" value={formatMoney(s.openingCash)} />
      <Line
        label={nonCashOf(s.summary).length ? 'Cash sales' : `Sales (${s.summary.salesCount})`}
        value={`+ ${formatMoney(cashSalesOf(s.summary))}`}
      />
      <Line
        label={`Refunds (${s.summary.refundsCount})`}
        value={`− ${formatMoney(s.summary.refundsTotal)}`}
      />
      <Line label="Cash in" value={`+ ${formatMoney(s.summary.cashIn)}`} />
      <Line label="Cash out" value={`− ${formatMoney(s.summary.cashOut)}`} />
      <Line
        label="Should be in the drawer"
        value={formatMoney(s.summary.expectedCash)}
        strong
      />
      {nonCashOf(s.summary).length > 0 && (
        <div className="mt-2 border-t border-dashed border-stroke pt-2 dark:border-strokedark">
          <p className="text-xs font-semibold uppercase">Not in the drawer</p>
          {nonCashOf(s.summary).map((x) => (
            <Line key={x.method} label={x.label} value={formatMoney(x.total)} />
          ))}
          <Line label={`All sales (${s.summary.salesCount})`} value={formatMoney(s.summary.salesTotal)} />
        </div>
      )}
      {s.countedCash != null && (
        <>
          <Line label="Counted" value={formatMoney(s.countedCash)} />
          <Line
            label="Difference"
            value={differenceText(s.difference)}
            strong
          />
        </>
      )}
    </div>
    )}

    {s.moves.length > 0 && (
      <div className="border-t border-stroke pt-3 text-xs dark:border-strokedark">
        <p className="mb-1 font-semibold uppercase text-bodydark2">
          Cash in / out
        </p>
        {s.moves.map((m, i) => (
          <div key={i} className="flex justify-between gap-2 py-0.5">
            <span>
              {formatDateTime(m.at)} · {m.by.name}
              {m.note ? ` · ${m.note}` : ''}
            </span>
            <span>
              {m.type === 'out' ? '−' : '+'} {formatMoney(m.amount)}
            </span>
          </div>
        ))}
      </div>
    )}
    {s.note && <p className="mt-3 text-xs text-body">Note: {s.note}</p>}
  </div>
);

export default ShiftReport;
