import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { TrashIcon } from '@heroicons/react/24/outline';
import Modal from './Dialog/Modal';
import MedicineSearch from './MedicineSearch';
import { createPurchaseRequest } from '../services/purchaseRequests';
import { formatDate, newRequestId } from '../utils/common';
import type { Medicine } from '../types';

export type PurchaseRequestDraftLine = {
  medicineId: string;
  medicineName: string;
  company: string;
  formula: string;
  strength?: string;
  soldQty: number;
  stock?: number;
};

interface PurchaseRequestDialogProps {
  isOpen: boolean;
  close: () => void;
  doctor: { id: string; name: string };
  // Doctors do not see stock levels.
  showStock?: boolean;
  period: { from: string; to: string };
  lines: PurchaseRequestDraftLine[];
}

type Row = PurchaseRequestDraftLine & { qty: string };

// Review the medicines (quantity starts at what was sold) and save the request.
const PurchaseRequestDialog = ({ isOpen, close, doctor, period, lines, showStock = true }: PurchaseRequestDialogProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(newRequestId());

  useEffect(() => {
    if (!isOpen) return;
    setRows(lines.map((l) => ({ ...l, qty: String(l.soldQty || 1) })));
    setNote('');
    requestId.current = newRequestId();
  }, [isOpen, lines]);

  const bad = (r: Row) => !Number.isInteger(Number(r.qty)) || Number(r.qty) <= 0;
  const invalid = rows.length === 0 || rows.some(bad);

  const add = (m: Medicine) =>
    setRows((rs) => [
      ...rs,
      {
        medicineId: m.id,
        medicineName: m.name,
        company: m.company,
        formula: m.formula,
        strength: m.strength,
        soldQty: 0,
        stock: m.availableQty,
        qty: String(Math.max(m.minStock, 1)),
      },
    ]);

  const save = async () => {
    if (invalid || saving) return;
    setSaving(true);
    const res = await createPurchaseRequest({
      doctorId: doctor.id,
      from: period.from,
      to: period.to,
      items: rows.map((r) => ({ medicineId: r.medicineId, quantity: Number(r.qty), soldQty: r.soldQty })),
      note: note.trim(),
      clientRequestId: requestId.current,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(`Purchase request ${res.data.requestNo} created`);
    close();
    navigate(`/purchase-requests/${res.data.id}`, { state: { from: { to: location.pathname, label: doctor.name } } });
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title="New purchase request"
      subtitle={`${doctor.name} · sales ${formatDate(period.from)} – ${formatDate(period.to)}. Quantities start at what was sold; change them as needed.`}
      size="xl"
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={invalid || saving}>
            {saving ? 'Saving…' : `Create purchase request (${rows.length})`}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <MedicineSearch
          onSelect={add}
          selectedIds={rows.map((r) => r.medicineId)}
          placeholder="Add another medicine…"
          allowUnavailable
        />
        {rows.length === 0 ? (
          <p className="rounded-md bg-gray-2 px-4 py-6 text-center text-sm text-body dark:bg-meta-4">Add the medicines to buy.</p>
        ) : (
          <div className="max-h-[50vh] overflow-y-auto">
            <table className="table-simple">
              <thead>
                <tr>
                  <th>Medicine</th>
                  <th>Company</th>
                  <th className="text-right">Sold</th>
                  {showStock && <th className="text-right">In stock</th>}
                  <th className="w-32">Buy</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.medicineId}>
                    <td>
                      <span className="font-medium text-black dark:text-white">{[r.medicineName, r.strength].filter(Boolean).join(' ')}</span>
                      <span className="block text-xs text-body">{r.formula}</span>
                    </td>
                    <td>{r.company}</td>
                    <td className="text-right">{r.soldQty || '—'}</td>
                    {showStock && <td className="text-right">{r.stock ?? '—'}</td>}
                    <td>
                      <input
                        type="number"
                        min={1}
                        className={`input py-1.5 ${bad(r) ? 'input-error' : ''}`}
                        value={r.qty}
                        aria-label={`Quantity to buy of ${r.medicineName}`}
                        onChange={(e) => setRows((rs) => rs.map((x) => (x.medicineId === r.medicineId ? { ...x, qty: e.target.value } : x)))}
                      />
                    </td>
                    <td className="text-right">
                      <button
                        className="text-danger"
                        aria-label={`Remove ${r.medicineName}`}
                        onClick={() => setRows((rs) => rs.filter((x) => x.medicineId !== r.medicineId))}
                      >
                        <TrashIcon className="h-5 w-5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div>
          <label className="label">Note (optional)</label>
          <input className="input" value={note} placeholder="e.g. supplier, delivery date" onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-xs text-body">
          {showStock
            ? 'A purchase request does not change stock. When the medicines arrive, use “Receive stock” on each medicine to enter batch and expiry.'
            : 'The pharmacy will see your request and order the medicines. You can follow its status under Purchase Requests.'}
        </p>
      </div>
    </Modal>
  );
};

export default PurchaseRequestDialog;
