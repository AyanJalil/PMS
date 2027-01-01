import { useEffect, useMemo, useState } from 'react';
import { PlusIcon, XMarkIcon } from '@heroicons/react/24/outline';
import SuggestInput from './SuggestInput';
import { getMedicines } from '../services/medicines';

// A vendor's companies (GSK, Abbott…) as chips: type or pick one, Enter or
// Add to add it, ✕ to remove. Companies of the inventory are suggested.
const CompanyPicker = ({ list, onChange }: { list: string[]; onChange: (list: string[]) => void }) => {
  const [text, setText] = useState('');
  const [known, setKnown] = useState<string[]>([]);

  useEffect(() => {
    getMedicines().then((res) => res.success && setKnown([...new Set(res.data.map((m) => m.company))].sort()));
  }, []);

  const has = (c: string) => list.some((x) => x.toLowerCase() === c.trim().toLowerCase());
  const add = (c = text) => {
    const name = c.trim();
    if (name && !has(name)) onChange([...list, name].sort((a, b) => a.localeCompare(b)));
    setText('');
  };
  const suggest = useMemo(() => known.filter((c) => !has(c)), [known, list]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {list.length === 0 && <span className="text-sm text-body">No companies yet.</span>}
        {list.map((c) => (
          <span
            key={c}
            className="inline-flex items-center gap-1 rounded-full border border-stroke bg-gray-2 py-1 pl-3 pr-1.5 text-sm text-black dark:border-strokedark dark:bg-meta-4 dark:text-white"
          >
            {c}
            {known.length > 0 && !known.includes(c) && <span className="text-xs text-body">(none in stock)</span>}
            <button
              type="button"
              className="rounded-full p-0.5 text-body hover:bg-danger/10 hover:text-danger"
              aria-label={`Remove ${c}`}
              onClick={() => onChange(list.filter((x) => x !== c))}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex max-w-md gap-2">
        <div
          className="min-w-0 flex-1"
          onKeyDown={(e) => {
            // Enter adds what is typed (and does not submit a form around it).
            if (e.key === 'Enter' && !e.defaultPrevented && text.trim()) {
              e.preventDefault();
              add();
            }
          }}
        >
          <SuggestInput value={text} onChange={setText} suggestions={suggest} placeholder="Add a company, e.g. GSK" />
        </div>
        <button type="button" className="btn-outline" onClick={() => add()} disabled={!text.trim()}>
          <PlusIcon className="h-4 w-4" /> Add
        </button>
      </div>
    </div>
  );
};

export default CompanyPicker;
