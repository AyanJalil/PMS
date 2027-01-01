import { Fragment, useState, type DragEvent } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowsRightLeftIcon,
  EyeIcon,
  EyeSlashIcon,
  PlusIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import {
  BILL_COLUMNS,
  COLUMN_LABEL,
  DEFAULT_BILL_LAYOUT,
  FIELD_LABEL,
  REQUIRED_COLUMNS,
  REQUIRED_FIELDS,
  fieldJoinRow,
  fieldToGap,
  flipRow,
  hiddenFields,
  hideField,
  isWide,
  moveColumn,
  moveRow,
  swapFields,
  toggleColumn,
  type BillColumn,
  type BillField,
  type BillLayout,
} from '../../utils/billLayout';

// Bill Settings: drag the parts of the bill into the order and places wanted.
// Rows move up and down (drag the ⠿ handle, or the arrows); a field dropped on
// another swaps with it, dropped on the empty half of a row joins it side by
// side, dropped between rows gets a row of its own, dropped in "Not on the
// bill" is left off. The medicines table's columns are dragged the same way.

type Drag = { kind: 'row'; index: number } | { kind: 'field'; field: BillField } | { kind: 'col'; col: BillColumn } | null;

const Handle = () => (
  <span aria-hidden className="cursor-grab select-none px-1 text-lg leading-none text-bodydark2">
    ⠿
  </span>
);

const BillLayoutEditor = ({ value, onChange }: { value: BillLayout; onChange: (l: BillLayout) => void }) => {
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const hidden = hiddenFields(value);

  const start = (e: DragEvent, d: Drag) => {
    e.stopPropagation();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // Firefox needs data to start a drag
    setDrag(d);
  };
  const end = () => {
    setDrag(null);
    setOver(null);
  };
  // A drop target: id for the highlight, accepts() says what may land here.
  const target = (id: string, accepts: (d: NonNullable<Drag>) => boolean, drop: (d: NonNullable<Drag>) => void) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag || !accepts(drag)) return;
      e.preventDefault();
      e.stopPropagation();
      if (over !== id) setOver(id);
    },
    onDragLeave: () => over === id && setOver(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (drag && accepts(drag)) drop(drag);
      end();
    },
  });
  const lit = (id: string) => (over === id ? 'border-primary bg-primary/10' : '');

  const gap = (index: number) => {
    const id = `gap-${index}`;
    const active = drag?.kind === 'row' || drag?.kind === 'field';
    return (
      <li
        key={id}
        aria-hidden
        className={`rounded border-2 border-dashed transition-all ${active ? 'my-0.5 h-5 border-stroke dark:border-strokedark' : 'h-1 border-transparent'} ${lit(id)}`}
        {...target(
          id,
          (d) => d.kind === 'row' || d.kind === 'field',
          (d) => onChange(d.kind === 'row' ? moveRow(value, d.index, index) : d.kind === 'field' ? fieldToGap(value, d.field, index) : value),
        )}
      />
    );
  };

  const chip = (field: BillField) => {
    const id = `chip-${field}`;
    const required = REQUIRED_FIELDS.includes(field);
    return (
      <div
        key={field}
        draggable
        onDragStart={(e) => start(e, { kind: 'field', field })}
        onDragEnd={end}
        className={`flex min-w-0 flex-1 cursor-grab items-center gap-1 rounded-md border bg-white px-2 py-1.5 text-sm dark:bg-boxdark ${
          drag?.kind === 'field' && drag.field === field ? 'opacity-40' : ''
        } ${lit(id) || 'border-stroke dark:border-strokedark'}`}
        {...target(
          id,
          (d) => d.kind === 'field' && d.field !== field,
          (d) => d.kind === 'field' && onChange(swapFields(value, d.field, field)),
        )}
      >
        <span className="truncate text-black dark:text-white">{FIELD_LABEL[field]}</span>
        {!required && (
          <button
            type="button"
            className="ml-auto shrink-0 rounded p-0.5 text-body hover:bg-gray-2 hover:text-danger dark:hover:bg-meta-4"
            title="Take off the bill"
            aria-label={`Take ${FIELD_LABEL[field]} off the bill`}
            onClick={() => onChange(hideField(value, field))}
          >
            <XMarkIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label className="label">Bill layout</label>
        <button
          type="button"
          className="text-xs font-medium text-primary hover:underline"
          onClick={() => onChange(JSON.parse(JSON.stringify(DEFAULT_BILL_LAYOUT)))}
        >
          Default layout
        </button>
      </div>
      <p className="mb-2 text-xs text-body">
        Drag <span className="font-semibold">⠿</span> to move a row. Drag a field onto another to swap them (e.g. Bill
        No ↔ Date), onto the dashed half of a row to put two side by side, or between rows to give it a row of its own.
      </p>

      <ol className="rounded-lg border border-stroke p-2 dark:border-strokedark" aria-label="Bill rows, top to bottom">
        {value.rows.map((row, i) => {
          const single = row.length === 1;
          const canJoin = single && !isWide(row[0]);
          const joinId = `join-${i}`;
          return (
            <Fragment key={row.join('-')}>
              {gap(i)}
              <li
                draggable
                onDragStart={(e) => start(e, { kind: 'row', index: i })}
                onDragEnd={end}
                className={`flex items-center gap-1.5 rounded-md bg-gray-2/60 p-1 dark:bg-meta-4/40 ${drag?.kind === 'row' && drag.index === i ? 'opacity-40' : ''}`}
                aria-label={`Row ${i + 1}: ${row.map((f) => FIELD_LABEL[f]).join(' and ')}`}
              >
                <Handle />
                <div className="flex min-w-0 flex-1 gap-1.5">
                  {row.map((f) => chip(f))}
                  {canJoin && (
                    <div
                      className={`flex flex-1 items-center justify-center rounded-md border-2 border-dashed px-2 text-[11px] text-bodydark2 ${
                        lit(joinId) || 'border-stroke dark:border-strokedark'
                      }`}
                      {...target(
                        joinId,
                        (d) => d.kind === 'field' && !isWide(d.field) && d.field !== row[0],
                        (d) => d.kind === 'field' && onChange(fieldJoinRow(value, d.field, i)),
                      )}
                    >
                      drop a field here: side by side
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center">
                  {row.length === 2 && (
                    <button
                      type="button"
                      className="rounded p-1 text-body hover:bg-white dark:hover:bg-boxdark"
                      title="Swap left and right"
                      aria-label={`Swap ${FIELD_LABEL[row[0]]} and ${FIELD_LABEL[row[1]]}`}
                      onClick={() => onChange(flipRow(value, i))}
                    >
                      <ArrowsRightLeftIcon className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded p-1 text-body hover:bg-white disabled:opacity-30 dark:hover:bg-boxdark"
                    disabled={i === 0}
                    aria-label={`Move row ${i + 1} up`}
                    onClick={() => onChange(moveRow(value, i, i - 1))}
                  >
                    <ArrowUpIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="rounded p-1 text-body hover:bg-white disabled:opacity-30 dark:hover:bg-boxdark"
                    disabled={i === value.rows.length - 1}
                    aria-label={`Move row ${i + 1} down`}
                    onClick={() => onChange(moveRow(value, i, i + 2))}
                  >
                    <ArrowDownIcon className="h-4 w-4" />
                  </button>
                </div>
              </li>
            </Fragment>
          );
        })}
        {gap(value.rows.length)}
      </ol>

      {/* Fields left off the bill: drop here to hide, + to put back at the end */}
      <div
        className={`mt-2 rounded-lg border-2 border-dashed p-2 ${lit('hidden') || 'border-stroke dark:border-strokedark'}`}
        {...target(
          'hidden',
          (d) => d.kind === 'field' && !REQUIRED_FIELDS.includes(d.field),
          (d) => d.kind === 'field' && onChange(hideField(value, d.field)),
        )}
      >
        <p className="mb-1 text-xs font-medium text-body">Not on the bill</p>
        {hidden.length === 0 ? (
          <p className="text-xs text-bodydark2">Everything is printed. Drag a field here to leave it off.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {hidden.map((f) => (
              <button
                key={f}
                type="button"
                draggable
                onDragStart={(e) => start(e, { kind: 'field', field: f })}
                onDragEnd={end}
                onClick={() => onChange(fieldToGap(value, f, value.rows.length))}
                className="flex items-center gap-1 rounded-md border border-stroke px-2 py-1 text-xs text-body hover:border-primary hover:text-primary dark:border-strokedark"
                title="Drag onto the bill, or click to add it at the bottom"
              >
                <PlusIcon className="h-3.5 w-3.5" /> {FIELD_LABEL[f]}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Medicines table columns */}
      <p className="mb-1 mt-3 text-xs font-medium text-body">Medicines table columns (drag to reorder)</p>
      <div className="flex flex-wrap gap-1.5" aria-label="Medicines table columns">
        {value.columns.map((c) => {
          const id = `col-${c}`;
          return (
            <div
              key={c}
              draggable
              onDragStart={(e) => start(e, { kind: 'col', col: c })}
              onDragEnd={end}
              className={`flex cursor-grab items-center gap-1 rounded-md border bg-white px-2 py-1 text-sm dark:bg-boxdark ${
                drag?.kind === 'col' && drag.col === c ? 'opacity-40' : ''
              } ${lit(id) || 'border-stroke dark:border-strokedark'}`}
              {...target(
                id,
                (d) => d.kind === 'col' && d.col !== c,
                (d) => d.kind === 'col' && onChange(moveColumn(value, d.col, c)),
              )}
            >
              <Handle />
              <span className="text-black dark:text-white">{COLUMN_LABEL[c]}</span>
              {!REQUIRED_COLUMNS.includes(c) && (
                <button
                  type="button"
                  className="rounded p-0.5 text-body hover:text-danger"
                  title="Hide this column"
                  aria-label={`Hide the ${COLUMN_LABEL[c]} column`}
                  onClick={() => onChange(toggleColumn(value, c))}
                >
                  <EyeSlashIcon className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
        {/* the end of the list: drop to move a column last */}
        <div
          className={`min-w-8 rounded-md border-2 border-dashed ${drag?.kind === 'col' ? 'border-stroke dark:border-strokedark' : 'border-transparent'} ${lit('col-end')}`}
          {...target(
            'col-end',
            (d) => d.kind === 'col',
            (d) => d.kind === 'col' && onChange(moveColumn(value, d.col, null)),
          )}
        />
        {BILL_COLUMNS.filter((c) => !value.columns.includes(c)).map((c) => (
          <button
            key={c}
            type="button"
            className="flex items-center gap-1 rounded-md border border-dashed border-stroke px-2 py-1 text-sm text-bodydark2 hover:text-primary dark:border-strokedark"
            aria-label={`Show the ${COLUMN_LABEL[c]} column`}
            onClick={() => onChange(toggleColumn(value, c))}
          >
            <EyeIcon className="h-3.5 w-3.5" /> {COLUMN_LABEL[c]}
          </button>
        ))}
      </div>
    </div>
  );
};

export default BillLayoutEditor;
