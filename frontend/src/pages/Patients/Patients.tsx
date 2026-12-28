import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import { MagnifyingGlassIcon, PencilSquareIcon, UserPlusIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import PatientDialog from '../../components/Dialog/PatientDialog';
import useDebounce from '../../hooks/useDebounce';
import { getPatients } from '../../services/patients';
import { formatDate } from '../../utils/common';
import type { Patient } from '../../types';

const Patients = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [rows, setRows] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<{ open: boolean; patient: Patient | null }>({ open: false, patient: null });

  const load = async () => {
    setLoading(true);
    const res = await getPatients(debounced);
    setLoading(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    setRows(res.data);
  };

  useEffect(() => {
    load();
  }, [debounced]);

  const columns: TableColumn<Patient>[] = [
    {
      name: 'Patient',
      grow: 2,
      sortable: true,
      selector: (p) => p.name,
      cell: (p) => <span className="font-medium text-black dark:text-white">{p.name}</span>,
    },
    { name: 'Contact number', selector: (p) => p.phone },
    { name: 'Patient ID', selector: (p) => p.identifier || '—' },
    { name: 'Registered', sortable: true, selector: (p) => p.createdAt, format: (p) => formatDate(p.createdAt) },
    {
      name: '',
      right: true,
      cell: (p) => (
        <div className="flex gap-2">
          <button className="btn-outline btn-sm" onClick={() => navigate(`/patients/${p.id}`)}>History</button>
          <button
            className="btn-outline btn-sm"
            aria-label="Edit"
            onClick={(e) => {
              e.stopPropagation();
              setDialog({ open: true, patient: p });
            }}
          >
            <PencilSquareIcon className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="Patients"
        subtitle="Find a patient and see what has been supplied to them"
        actions={
          <button className="btn-primary" onClick={() => setDialog({ open: true, patient: null })}>
            <UserPlusIcon className="h-4 w-4" /> New patient
          </button>
        }
      />
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">{rows.length} patient(s)</h3>
          <div className="relative w-full md:w-80">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input className="input pl-9" placeholder="Search by name, phone or ID…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            onRowClicked={(p) => navigate(`/patients/${p.id}`)}
            emptyText="No patients found"
          />
        </div>
      </div>
      <PatientDialog
        isOpen={dialog.open}
        patient={dialog.patient}
        close={() => setDialog({ open: false, patient: null })}
        onSaved={() => {
          setDialog({ open: false, patient: null });
          load();
        }}
      />
    </>
  );
};

export default Patients;
