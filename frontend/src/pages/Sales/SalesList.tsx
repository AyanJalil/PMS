import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { MagnifyingGlassIcon, PlusIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import useDebounce from '../../hooks/useDebounce';
import { getSales } from '../../services/sales';
import { getDoctors } from '../../services/users';
import useStore from '../../store/store';
import { formatDateTime, formatMoney, todayISO } from '../../utils/common';
import { PAYMENT_METHOD, PAYMENT_METHODS, methodOf } from '../../constants';
import type { Sale, User } from '../../types';

// Admin: every sale, with cost and profit. Pharmacist: "My Sales", only the
// sales they made, without costs (the API leaves them out).
const SalesList = () => {
  const navigate = useNavigate();
  const mine = useStore((s) => s.userDetails?.role) !== 'admin';
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [doctorId, setDoctorId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [doctors, setDoctors] = useState<User[]>([]);
  const [rows, setRows] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getDoctors().then((res) => res.success && setDoctors(res.data));
  }, []);

  useEffect(() => {
    setLoading(true);
    getSales({ from, to, search: debounced, doctorId, paymentMethod, soldBy: mine ? 'me' : undefined }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [from, to, debounced, doctorId, paymentMethod, mine]);

  // Net of returns: what customers actually paid and kept.
  const total = rows.reduce((s, r) => s + r.grandTotal - (r.returnedTotal ?? 0), 0);
  // What the medicines kept by customers cost the pharmacy, and the profit on them.
  const cost = rows.reduce((s, r) => s + (r.costTotal ?? 0) - (r.returnedCost ?? 0), 0);
  const profit = total - cost;
  const margin = total > 0 ? (profit / total) * 100 : 0;
  const tone = profit < 0 ? 'text-meta-1' : profit === 0 ? 'text-body' : 'text-meta-3';
  const returned = rows.reduce((s, r) => s + (r.returnedTotal ?? 0), 0);
  const discount = rows.reduce((s, r) => s + (r.discount ?? 0), 0);
  const cards = mine
    ? [
        { label: 'Sales', value: String(rows.length), cls: 'text-black dark:text-white' },
        { label: 'Sold (after returns)', value: formatMoney(total), cls: 'text-black dark:text-white' },
        { label: 'Returned', value: formatMoney(returned), cls: returned > 0 ? 'text-danger' : 'text-black dark:text-white' },
        { label: 'Discount given', value: formatMoney(discount), cls: 'text-black dark:text-white' },
      ]
    : [
    { label: 'Original cost', value: formatMoney(cost), cls: 'text-black dark:text-white' },
    { label: 'Sale', value: formatMoney(total), cls: 'text-black dark:text-white' },
    { label: 'Profit', value: formatMoney(profit), cls: tone },
    { label: 'Margin', value: `${margin.toFixed(1)}%`, cls: tone },
      ];

  const columns: TableColumn<Sale>[] = [
    {
      name: 'Invoice',
      sortable: true,
      selector: (s) => s.invoiceNo,
      cell: (s) => <span className="font-medium text-primary">{s.invoiceNo}</span>,
    },
    { name: 'Date / time', grow: 1.5, sortable: true, selector: (s) => s.createdAt, format: (s) => formatDateTime(s.createdAt) },
    {
      name: 'Patient',
      selector: (s) => s.patient?.name ?? '',
      cell: (s) => (s.patient ? s.patient.name : <span className="text-bodydark2">Walk-in</span>),
    },
    {
      name: 'Doctor',
      sortable: true,
      selector: (s) => s.doctor?.name ?? '',
      cell: (s) =>
        s.doctor ? (
          <span className="badge bg-meta-5/10 text-meta-5">{s.doctor.name}</span>
        ) : (
          <span className="text-bodydark2">—</span>
        ),
    },
    { name: 'Items', right: true, selector: (s) => s.items.length },
    ...(mine ? [] : [{ name: 'Sold by', selector: (s: Sale) => s.soldBy.name }]),
    {
      name: 'Payment',
      sortable: true,
      selector: (s) => methodOf(s.payment),
      cell: (s) => (
        <span title={s.payment?.reference ? `Txn ${s.payment.reference}` : undefined}>
          <span className={`badge ${PAYMENT_METHOD[methodOf(s.payment)].className}`}>
            {PAYMENT_METHOD[methodOf(s.payment)].label}
          </span>
        </span>
      ),
    },
    {
      name: 'Total',
      right: true,
      sortable: true,
      selector: (s) => s.grandTotal,
      cell: (s) => (
        <span className="text-right">
          <span className="block font-medium text-black dark:text-white">{formatMoney(s.grandTotal)}</span>
          {(s.discount ?? 0) > 0 && (
            <span className="block text-xs text-body">−{formatMoney(s.discount!)} discount</span>
          )}
          {(s.returnedTotal ?? 0) > 0 && (
            <span className="block text-xs text-danger">−{formatMoney(s.returnedTotal!)} returned</span>
          )}
        </span>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName={mine ? 'My Sales' : 'Sales & Invoices'}
        subtitle={
          mine
            ? 'The sales you made at the counter, with their invoices'
            : 'Every completed sale with its invoice, and the doctor whose prescription it was'
        }
        actions={
          <Link to="/sales/new" className="btn-primary">
            <PlusIcon className="h-4 w-4" /> New sale
          </Link>
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card p-4">
            <p className="text-xs uppercase text-bodydark2">{c.label}</p>
            <p className={`mt-1 text-lg font-semibold ${c.cls}`}>{c.value}</p>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <input type="date" className="input w-auto" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
            <span className="text-body">to</span>
            <input type="date" className="input w-auto" value={to} min={from} max={todayISO()} onChange={(e) => e.target.value && setTo(e.target.value)} />
            <select className="input w-auto" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Doctor">
              <option value="">All sales</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <select className="input w-auto" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} aria-label="Payment method">
              <option value="">All payments</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>{PAYMENT_METHOD[m].label}</option>
              ))}
            </select>
            <span className="ml-2 text-body">
              {rows.length} sale(s) · <span className="font-semibold text-black dark:text-white">{formatMoney(total)}</span>
            </span>
          </div>
          <div className="relative w-full md:w-72">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input className="input pl-9" placeholder="Invoice no., patient, phone or doctor…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            onRowClicked={(s) => navigate(`/invoice/${s.id}`)}
            emptyText="No sales in this period"
          />
        </div>
      </div>
    </>
  );
};

export default SalesList;
