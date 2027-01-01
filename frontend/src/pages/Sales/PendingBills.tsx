import { useEffect, useRef, useState } from 'react';
import Modal from '../../components/Dialog/Modal';
import { formatDate, formatMoney } from '../../utils/common';
import type { Bill } from '../../types';

// The cash counter's queue: bills sent by the bill counters, oldest first.
//   ↑ ↓ pick · Enter open it in the sale (then pay as usual) · Del twice cancel · Esc back

interface PendingBillsProps {
  isOpen: boolean;
  bills: Bill[];
  openHere: Record<string, number>; // bill id -> the held bill (1…9) it is open in
  close: () => void;
  onOpen: (bill: Bill) => void;
  onCancel: (bill: Bill) => void;
}

const itemsText = (b: Bill) =>
  b.items
    .map((l) => `${l.medicineName}${l.strength ? ` ${l.strength}` : ''} × ${l.boxes ? `${l.boxes} box${l.quantity ? ` + ${l.quantity}` : ''}` : l.quantity}`)
    .join(', ');

const PendingBills = ({ isOpen, bills, openHere, close, onOpen, onCancel }: PendingBillsProps) => {
  const [active, setActive] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActive(0);
    setConfirmId(null);
    setTimeout(() => listRef.current?.focus(), 30);
  }, [isOpen]);

  // The list can arrive after the dialog opened (it is fetched on F3): give it
  // the keyboard as soon as it is there.
  const hasBills = bills.length > 0;
  useEffect(() => {
    if (isOpen && hasBills) setTimeout(() => listRef.current?.focus(), 30);
  }, [isOpen, hasBills]);

  // The queue refreshes while open: keep the pick inside it.
  useEffect(() => {
    setActive((a) => Math.max(0, Math.min(a, bills.length - 1)));
  }, [bills.length]);

  useEffect(() => {
    listRef.current?.querySelectorAll('li')[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    const b = bills[active];
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setConfirmId(null);
      setActive((a) => Math.min(bills.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setConfirmId(null);
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && b) {
      e.preventDefault();
      onOpen(b);
    } else if (e.key === 'Delete' && b) {
      e.preventDefault();
      if (confirmId === b.id) {
        setConfirmId(null);
        onCancel(b);
      } else setConfirmId(b.id);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={`Pending bills (${bills.length})`}
      subtitle="Sent by the bill counter. Open one, check it with the customer and take the payment."
      size="lg"
    >
      {bills.length === 0 ? (
        <p className="py-10 text-center text-sm text-body">
          No bills are waiting. New ones show up here by themselves.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <ul
            ref={listRef}
            tabIndex={0}
            onKeyDown={onKey}
            role="listbox"
            aria-label="Pending bills"
            className="max-h-[55vh] overflow-y-auto rounded-lg border border-stroke outline-none focus:ring-2 focus:ring-primary/30 dark:border-strokedark"
          >
            {bills.map((b, i) => (
              <li
                key={b.id}
                role="option"
                aria-selected={i === active}
                className={`flex cursor-pointer items-center justify-between gap-4 border-b border-stroke px-4 py-3 last:border-0 dark:border-strokedark ${
                  i === active ? 'bg-primary text-white' : ''
                }`}
                onMouseEnter={() => setActive(i)}
                onClick={() => onOpen(b)}
              >
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {b.billNo}
                    {openHere[b.id] && (
                      <span className={`ml-2 rounded px-1.5 text-[11px] font-semibold ${i === active ? 'bg-white/20' : 'bg-primary/10 text-primary'}`}>
                        Open in bill {openHere[b.id]}
                      </span>
                    )}
                    <span className={`ml-2 text-sm font-normal ${i === active ? 'text-white/80' : 'text-body'}`}>
                      {formatDate(b.createdAt, 'hh:mm a')} · by {b.createdBy.name}
                      {b.patient ? ` · ${b.patient.name}` : ''}
                      {b.doctor ? ` · ${b.doctor.name}` : ''}
                    </span>
                  </span>
                  <span className={`block truncate text-xs ${i === active ? 'text-white/80' : 'text-body'}`}>
                    {itemsText(b)}
                  </span>
                  {confirmId === b.id && (
                    <span className="mt-1 block text-xs font-semibold">
                      Press Del again to cancel this bill
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-lg font-bold tabular-nums">{formatMoney(b.total)}</span>
                  <span className={`block text-xs ${i === active ? 'text-white/80' : 'text-body'}`}>
                    {b.items.length} item(s){b.discountPercent ? ` · ${b.discountPercent}% off` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-body">
            <span>
              <kbd className="kbd">↑ ↓</kbd> pick · <kbd className="kbd">Enter</kbd> open ·{' '}
              <kbd className="kbd">Del</kbd> twice cancel · <kbd className="kbd">Esc</kbd> back
            </span>
            <span>The sale on screen is put on hold, not lost</span>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default PendingBills;
