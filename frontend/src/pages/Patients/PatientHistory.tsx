import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { ShoppingCartIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import Loader from '../../common/Loader';
import { getPatientHistory } from '../../services/patients';
import { formatDateTime, formatMoney } from '../../utils/common';
import type { PatientHistory as History } from '../../types';

const PatientHistory = () => {
  const { id = '' } = useParams();
  const [data, setData] = useState<History | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    getPatientHistory(id).then((res) => {
      if (!res.success) {
        setNotFound(true);
        toast.error(res.message);
        return;
      }
      setData(res.data);
    });
  }, [id]);

  if (notFound) return <EmptyState text="Patient not found" />;
  if (!data) return <Loader fullScreen={false} />;

  const { patient, sales } = data;
  const totalSpent = sales.reduce((s, x) => s + x.grandTotal, 0);
  const doctors = new Set(sales.map((s) => s.doctor?.name).filter(Boolean));

  return (
    <>
      <Breadcrumb
        back={{ to: '/patients', label: 'Patients' }}
        pageName={patient.name}
        subtitle={`${patient.phone}${patient.identifier ? ` · ${patient.identifier}` : ''}`}
        actions={
          <Link to={`/sales/new?patient=${patient.id}`} className="btn-primary">
            <ShoppingCartIcon className="h-4 w-4" /> New sale for patient
          </Link>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card p-5"><p className="text-sm text-body">Invoices</p><p className="mt-1 text-title-md font-bold text-black dark:text-white">{sales.length}</p></div>
        <div className="card p-5"><p className="text-sm text-body">Total purchased</p><p className="mt-1 text-title-md font-bold text-black dark:text-white">{formatMoney(totalSpent)}</p></div>
        <div className="card p-5"><p className="text-sm text-body">Prescribing doctors</p><p className="mt-1 text-title-md font-bold text-black dark:text-white">{doctors.size}<span className="ml-2 text-sm font-normal text-body">{[...doctors].join(', ')}</span></p></div>
      </div>

      <div className="card">
        <div className="card-header"><h3 className="card-title">Medicines supplied</h3></div>
        {sales.length === 0 ? (
          <EmptyState text="Nothing supplied to this patient yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table-simple">
              <thead><tr><th>Date</th><th>Invoice</th><th>Medicine</th><th className="text-right">Qty</th><th className="text-right">Unit price</th><th className="text-right">Line total</th><th>Doctor</th></tr></thead>
              <tbody>
                {sales.flatMap((s) =>
                  s.items.map((l, i) => (
                    <tr key={`${s.id}-${l.medicineId}`}>
                      {i === 0 && (
                        <>
                          <td rowSpan={s.items.length} className="align-top">{formatDateTime(s.createdAt)}</td>
                          <td rowSpan={s.items.length} className="align-top">
                            <Link to={`/invoice/${s.id}`} className="font-medium text-primary hover:underline">{s.invoiceNo}</Link>
                            <span className="block text-xs text-body">{formatMoney(s.grandTotal)}</span>
                          </td>
                        </>
                      )}
                      <td>
                        <span className="text-black dark:text-white">{l.medicineName} {l.strength}</span>
                        <span className="block text-xs text-body">{l.formula}</span>
                      </td>
                      <td className="text-right">{l.quantity}</td>
                      <td className="text-right">{formatMoney(l.unitPrice)}</td>
                      <td className="text-right">{formatMoney(l.lineTotal)}</td>
                      {i === 0 && (
                        <td rowSpan={s.items.length} className="align-top">
                          {s.doctor ? <span className="text-meta-5">{s.doctor.name}</span> : <span className="text-body">—</span>}
                        </td>
                      )}
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </>
  );
};

export default PatientHistory;
