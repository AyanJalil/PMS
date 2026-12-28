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
import { formatDateTime, formatMoney, todayISO } from '../../utils/common';
import type { Sale, User } from '../../types';

const SalesList = () => {
  const navigate = useNavigate();
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [doctorId, setDoctorId] = useState('');
  const [doctors, setDoctors] = useState<User[]>([]);
  const [rows, setRows] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getDoctors().then((res) => res.success && setDoctors(res.data));
  }, []);

  useEffect(() => {
    setLoading(true);
    getSales({ from, to, search: debounced, doctorId }).then((res) => {
      setLoading(false);
      if (!res.success) {
        toast.error(res.message);
        return;
      }
      setRows(res.data);
    });
  }, [from, to, debounced, doctorId]);

  const total = rows.reduce((s, r) => s + r.grandTotal, 0);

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
    { name: 'Sold by', selector: (s) => s.soldBy.name },
    {
      name: 'Total',
      right: true,
      sortable: true,
      selector: (s) => s.grandTotal,
      cell: (s) => <span className="font-medium text-black dark:text-white">{formatMoney(s.grandTotal)}</span>,
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Sales & Invoices"
        subtitle="Every completed sale with its invoice, and the doctor whose prescription it was"
        actions={
          <Link to="/sales/new" className="btn-primary">
            <PlusIcon className="h-4 w-4" /> New sale
          </Link>
        }
      />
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
