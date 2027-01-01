import { useEffect, useState } from 'react';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import ClickOutside from './ClickOutside';
import { StockBadge } from './StatusBadge';
import useDebounce from '../hooks/useDebounce';
import { getMedicines } from '../services/medicines';
import { formatMoney, hasBox, medicineLabel } from '../utils/common';
import type { Medicine } from '../types';

interface MedicineSearchProps {
  onSelect: (m: Medicine) => void;
  // Already in the cart: shown as "added".
  selectedIds?: string[];
  placeholder?: string;
  // Fetch again when this changes (e.g. after a sale changes stock).
  refreshKey?: number;
  // Purchase requests may name a medicine that is out of stock.
  allowUnavailable?: boolean;
}

// Search by medicine name, company or formula and pick one.
const MedicineSearch = ({
  onSelect,
  selectedIds = [],
  placeholder = 'Search medicine by name, company or formula…',
  refreshKey = 0,
  allowUnavailable = false,
}: MedicineSearchProps) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(false);
  const debounced = useDebounce(query, 200);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    getMedicines({ search: debounced }).then((res) => {
      if (!alive) return;
      setLoading(false);
      setResults(res.success ? res.data.slice(0, 12) : []);
    });
    return () => {
      alive = false;
    };
  }, [debounced, open, refreshKey]);

  return (
    <ClickOutside onClick={() => setOpen(false)} className="relative">
      <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-[22px] h-4 w-4 -translate-y-1/2 text-bodydark2" />
      <input
        className="input pl-9"
        placeholder={placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <div className="absolute z-99 mt-1 max-h-96 w-full overflow-y-auto rounded-lg border border-stroke bg-white shadow-default dark:border-strokedark dark:bg-boxdark">
          {loading && results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-body">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-4 py-3 text-sm text-body">No medicine matches “{query}”.</p>
          ) : (
            results.map((m) => {
              const added = selectedIds.includes(m.id);
              const unavailable = !allowUnavailable && m.availableQty === 0;
              return (
                <button
                  key={m.id}
                  disabled={unavailable || added}
                  className="flex w-full items-center justify-between gap-3 border-b border-stroke px-4 py-2.5 text-left last:border-0 hover:bg-gray-2 disabled:cursor-not-allowed disabled:opacity-60 dark:border-strokedark dark:hover:bg-meta-4"
                  onClick={() => {
                    onSelect(m);
                    setOpen(false);
                    setQuery('');
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-black dark:text-white">
                      {medicineLabel(m)}
                    </span>
                    <span className="block truncate text-xs text-body">
                      {m.formula} · {m.company}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-medium text-black dark:text-white">
                      {formatMoney(m.salePrice)}
                      {hasBox(m) && m.boxPrice != null && (
                        <span className="font-normal text-body"> · box {formatMoney(m.boxPrice)}</span>
                      )}
                    </span>
                    {added ? (
                      <span className="badge bg-meta-5/10 text-meta-5">Added</span>
                    ) : (
                      <StockBadge availableQty={m.availableQty} isLowStock={m.isLowStock} />
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </ClickOutside>
  );
};

export default MedicineSearch;
