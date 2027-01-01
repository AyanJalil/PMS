import type { ReactNode } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ArrowsRightLeftIcon, TruckIcon } from '@heroicons/react/24/outline';
import { CheckIcon } from '@heroicons/react/20/solid';
import { formatMoney } from '../utils/common';
import type { VendorChoice, VendorOptions, VendorPickReason } from '../types';

// Picking the vendor of each line on a new purchase request. The server
// suggests one (default vendor, else lowest price, else who supplies the
// company); the admin can pick any other active vendor.

export const REASON_LABEL: Record<VendorPickReason, string> = {
  default: 'Default vendor',
  lowest: 'Lowest price',
  company: 'Supplies this company',
  only: 'Only vendor',
};

// A per-unit price as the line counts it: per box when size > 1.
export const priceText = (perUnit: number | null | undefined, size = 1) =>
  perUnit == null ? 'no price' : `${formatMoney(perUnit * size)}/${size > 1 ? 'box' : 'unit'}`;

// The choice for a line: a medicine in the inventory by id, a new one by company.
export const choiceFor = (opts: VendorOptions | null, line: { medicineId?: string; company: string }) =>
  (line.medicineId ? opts?.medicines[line.medicineId] : opts?.companies[line.company]) ?? null;

// Per-unit price of a vendor on a line (null: not known).
export const priceOf = (choice: VendorChoice | null, vendorId: string) =>
  choice?.options.find((o) => o.vendorId === vendorId)?.price ?? null;

// One vendor's part of the request: how many lines and about what it costs.
export type VendorGroup = { vendorId: string; name: string; lines: number; estimate: number; unknown: number };

export const groupByVendor = (
  lines: { vendorId: string; estimate: number | null }[],
  vendors: VendorOptions['vendors'],
): VendorGroup[] => {
  const map = new Map<string, VendorGroup>();
  for (const l of lines) {
    const g = map.get(l.vendorId) ?? {
      vendorId: l.vendorId,
      name: vendors.find((v) => v.id === l.vendorId)?.name ?? 'No vendor yet',
      lines: 0,
      estimate: 0,
      unknown: 0,
    };
    g.lines += 1;
    if (l.estimate == null) g.unknown += 1;
    else g.estimate += l.estimate;
    map.set(l.vendorId, g);
  }
  return [...map.values()];
};

// --- Lines grouped by vendor -----------------------------------------------

interface MoveVendorMenuProps {
  value: string;
  onChange: (vendorId: string) => void;
  choice: VendorChoice | null;
  vendors: VendorOptions['vendors'];
  size?: number;
  label: string;
  allowNone?: boolean;
}

// A small button on a line that moves it to another vendor.
export const MoveVendorMenu = ({ value, onChange, choice, vendors, size = 1, label, allowNone }: MoveVendorMenuProps) => {
  const known = new Set(choice?.options.map((o) => o.vendorId));
  const items = [
    ...(choice?.options ?? []).map((o) => ({
      id: o.vendorId,
      name: o.name,
      hint: `${priceText(o.price, size)}${o.isDefault ? ' · default' : ''}${choice?.chosen.vendorId === o.vendorId && choice.chosen.reason ? ` · ${REASON_LABEL[choice.chosen.reason].toLowerCase()}` : ''}`,
    })),
    ...vendors.filter((v) => !known.has(v.id)).map((v) => ({ id: v.id, name: v.name, hint: 'not their company · no price' })),
    ...(allowNone ? [{ id: '', name: 'No vendor yet', hint: 'choose when sending it' }] : []),
  ];
  return (
    <Menu>
      <MenuButton className="btn-outline btn-sm" aria-label={`Change vendor for ${label}`} title="Change vendor">
        <ArrowsRightLeftIcon className="h-4 w-4" />
      </MenuButton>
      <MenuItems
        anchor={{ to: 'bottom end', gap: 4 }}
        onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()}
        className="z-[100000] w-72 rounded-md border border-stroke bg-white py-1 shadow-card focus:outline-none dark:border-strokedark dark:bg-boxdark"
      >
        <p className="px-3 py-1.5 text-xs font-medium text-body">Order {label} from</p>
        {items.map((it) => (
          <MenuItem key={it.id || '_none'}>
            <button
              type="button"
              onClick={() => onChange(it.id)}
              className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-sm data-[focus]:bg-primary/10"
            >
              <span>
                <span className={`block ${it.id === value ? 'font-medium text-primary' : 'text-black dark:text-white'}`}>{it.name}</span>
                <span className="block text-xs text-body">{it.hint}</span>
              </span>
              {it.id === value && <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
            </button>
          </MenuItem>
        ))}
      </MenuItems>
    </Menu>
  );
};

interface VendorSectionsProps<T> {
  lines: T[];
  vendorOf: (line: T) => string; // '' = no vendor yet
  estimateOf: (line: T) => number | null;
  vendors: VendorOptions['vendors'];
  cols: ReactNode; // <colgroup> so every section's columns line up
  head: ReactNode; // the <tr> of column headings
  row: (line: T) => ReactNode; // one <tr>
  pending?: boolean; // purchase requests (may have no vendor) rather than orders
}

// One block per vendor: its name and total on top, its medicines below.
export function VendorSections<T>({ lines, vendorOf, estimateOf, vendors, cols, head, row, pending }: VendorSectionsProps<T>) {
  const groups = groupByVendor(lines.map((l) => ({ vendorId: vendorOf(l), estimate: estimateOf(l) })), vendors).sort(
    (a, b) => Number(!a.vendorId) - Number(!b.vendorId) || a.name.localeCompare(b.name),
  );
  const real = groups.filter((g) => g.vendorId).length;
  const what = pending ? 'purchase request' : 'order';
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-body">
        {real <= 1 ? `1 ${what}` : `${real} ${what}s, one per vendor`}
        {groups.some((g) => !g.vendorId) && (pending ? ' + 1 without a vendor' : '')}
        {' · '}change a medicine's vendor with <ArrowsRightLeftIcon className="inline h-3.5 w-3.5" />
      </p>
      {groups.map((g) => (
        <section
          key={g.vendorId || '_none'}
          aria-label={g.vendorId ? `Vendor ${g.name}` : 'No vendor yet'}
          className={`overflow-hidden rounded-md border ${g.vendorId ? 'border-stroke dark:border-strokedark' : pending ? 'border-stroke dark:border-strokedark' : 'border-danger/50'}`}
        >
          <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${g.vendorId ? 'bg-primary/5' : 'bg-warning/10'}`}>
            <span className="flex items-center gap-2 text-sm font-semibold text-black dark:text-white">
              <TruckIcon className="h-4 w-4 text-primary" />
              {g.vendorId ? g.name : pending ? 'No vendor yet' : 'Choose a vendor for these'}
              <span className="text-xs font-normal text-body">{g.lines} medicine(s)</span>
            </span>
            <span className="text-xs text-black dark:text-white">
              {g.estimate > 0 && <>about <span className="font-semibold">{formatMoney(g.estimate)}</span></>}
              {g.unknown > 0 && <span className="text-xs text-body">{g.estimate > 0 ? ' + ' : ''}{g.unknown} without a price</span>}
            </span>
          </div>
          <table className="table-simple table-fixed text-[13px] [&_td]:px-3 [&_td]:py-1.5 [&_th]:px-3 [&_th]:py-2 [&_th]:text-[10px] [&_.text-xs]:text-[11px] [&_.input]:py-1 [&_.input]:text-[13px]">
            {cols}
            <thead>{head}</thead>
            <tbody>{lines.filter((l) => vendorOf(l) === g.vendorId).map(row)}</tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
