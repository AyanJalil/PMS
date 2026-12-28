import { useEffect, useState } from 'react';
import { MagnifyingGlassIcon, UserPlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import ClickOutside from './ClickOutside';
import PatientDialog from './Dialog/PatientDialog';
import useDebounce from '../hooks/useDebounce';
import { getPatients } from '../services/patients';
import type { Patient } from '../types';

interface PatientPickerProps {
  value: Patient | null;
  onChange: (p: Patient | null) => void;
  optional?: boolean;
}

// Find a patient by name / phone / ID, or create one on the spot.
const PatientPicker = ({ value, onChange, optional = false }: PatientPickerProps) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const debounced = useDebounce(query, 250);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    getPatients(debounced).then((res) => {
      if (!alive) return;
      setLoading(false);
      setResults(res.success ? res.data.slice(0, 8) : []);
    });
    return () => {
      alive = false;
    };
  }, [debounced, open]);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary-light/40 px-4 py-3">
        <div>
          <p className="font-medium text-black dark:text-white">{value.name}</p>
          <p className="text-sm text-body">
            {value.phone}
            {value.identifier ? ` · ${value.identifier}` : ''}
          </p>
        </div>
        <button
          className="btn-outline btn-sm"
          onClick={() => onChange(null)}
          aria-label="Change patient"
        >
          <XMarkIcon className="h-4 w-4" /> Change
        </button>
      </div>
    );
  }

  return (
    <>
      <ClickOutside onClick={() => setOpen(false)} className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input
              className="input pl-9"
              placeholder={`Search patient by name, phone or ID${optional ? ' (optional)' : ''}`}
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
            />
          </div>
          <button className="btn-outline whitespace-nowrap" onClick={() => setDialogOpen(true)}>
            <UserPlusIcon className="h-4 w-4" /> New patient
          </button>
        </div>
        {open && (
          <div className="absolute z-99 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-stroke bg-white shadow-default dark:border-strokedark dark:bg-boxdark">
            {loading && results.length === 0 ? (
              <p className="px-4 py-3 text-sm text-body">Searching…</p>
            ) : results.length === 0 ? (
              <div className="px-4 py-3 text-sm text-body">
                No patient found.{' '}
                <button
                  className="font-medium text-primary"
                  onClick={() => {
                    setOpen(false);
                    setDialogOpen(true);
                  }}
                >
                  Add “{query || 'new patient'}”
                </button>
              </div>
            ) : (
              results.map((p) => (
                <button
                  key={p.id}
                  className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-gray-2 dark:hover:bg-meta-4"
                  onClick={() => {
                    onChange(p);
                    setOpen(false);
                    setQuery('');
                  }}
                >
                  <span className="font-medium text-black dark:text-white">{p.name}</span>
                  <span className="text-xs text-body">
                    {p.phone}
                    {p.identifier ? ` · ${p.identifier}` : ''}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </ClickOutside>
      <PatientDialog
        isOpen={dialogOpen}
        close={() => setDialogOpen(false)}
        initialName={/\d/.test(query) ? '' : query}
        onSaved={(p) => {
          setDialogOpen(false);
          setQuery('');
          onChange(p);
        }}
      />
    </>
  );
};

export default PatientPicker;
