import { ReactNode, RefObject, useEffect, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import useDebounce from '../hooks/useDebounce';

type Item<T> = { kind: 'none' } | { kind: 'option'; value: T } | { kind: 'create' };

interface KeyComboboxProps<T> {
  label: string;
  shortcut: string; // shown next to the label, e.g. "F4"
  value: T | null;
  onChange: (v: T | null) => void;
  load: (query: string) => Promise<T[]>;
  getKey: (v: T) => string;
  renderOption: (v: T) => ReactNode;
  renderValue: (v: T) => ReactNode;
  noneLabel: string; // first option, clears the value
  placeholder: string;
  inputRef: RefObject<HTMLInputElement>;
  onDone: () => void; // called after a choice or Esc: move focus on
  onCreate?: (query: string) => void; // offered when nothing matches
  createLabel?: (query: string) => string;
}

// A search box that is driven from the keyboard: type, ↑/↓, Enter, Esc.
function KeyCombobox<T>({
  label,
  shortcut,
  value,
  onChange,
  load,
  getKey,
  renderOption,
  renderValue,
  noneLabel,
  placeholder,
  inputRef,
  onDone,
  onCreate,
  createLabel,
}: KeyComboboxProps<T>) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<T[]>([]);
  const [highlight, setHighlight] = useState(0);
  const debounced = useDebounce(query, 150);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    load(debounced.trim()).then((list) => {
      if (!alive) return;
      setOptions(list.slice(0, 8));
    });
    return () => {
      alive = false;
    };
  }, [debounced, open]);

  const q = query.trim();
  const items: Item<T>[] = [
    { kind: 'none' },
    ...options.map((value) => ({ kind: 'option' as const, value })),
    ...(onCreate && q && options.length === 0 ? [{ kind: 'create' as const }] : []),
  ];

  // With text typed, start on the first match instead of "none".
  useEffect(() => {
    setHighlight(q && items.length > 1 ? 1 : 0);
  }, [options, q]);

  const choose = (item: Item<T> | undefined) => {
    if (!item) return;
    if (item.kind === 'create') {
      onCreate?.(q);
      setQuery('');
      setOpen(false);
      return;
    }
    onChange(item.kind === 'option' ? item.value : null);
    setQuery('');
    setOpen(false);
    onDone();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => (h + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => (h - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      choose(items[highlight]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setQuery('');
      setOpen(false);
      onDone();
    }
  };

  return (
    <div className="relative">
      <label className="label flex items-center justify-between">
        <span>{label}</span>
        <kbd className="kbd">{shortcut}</kbd>
      </label>
      {value && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary-light/40 px-3 py-2 text-sm">
          <span className="min-w-0 truncate">{renderValue(value)}</span>
          <button
            type="button"
            tabIndex={-1}
            className="text-body hover:text-danger"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => onChange(null)}
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>
      )}
      <input
        ref={inputRef}
        className="input py-2"
        placeholder={value ? 'Type to change…' : placeholder}
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={open}
        aria-label={label}
      />
      {open && (
        <ul className="absolute z-99 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-stroke bg-white shadow-default dark:border-strokedark dark:bg-boxdark">
          {items.map((item, i) => (
            <li
              key={item.kind === 'option' ? getKey(item.value) : item.kind}
              className={`cursor-pointer px-3 py-2 text-sm ${
                i === highlight ? 'bg-primary text-white' : 'hover:bg-gray-2 dark:hover:bg-meta-4'
              }`}
              // mousedown keeps focus in the input until the choice is made
              onMouseDown={(e) => {
                e.preventDefault();
                choose(item);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              {item.kind === 'none' ? (
                <span className="italic">{noneLabel}</span>
              ) : item.kind === 'create' ? (
                <span className="font-medium">+ {createLabel ? createLabel(q) : `Add “${q}”`}</span>
              ) : (
                renderOption(item.value)
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default KeyCombobox;
