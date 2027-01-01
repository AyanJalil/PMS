import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import Modal from '../../components/Dialog/Modal';
import { receiveStock } from '../../services/medicines';
import UnitToggle, { type QtyUnit } from '../../components/UnitToggle';
import { hasBox, medicineLabel, packText, todayISO } from '../../utils/common';
import type { Medicine } from '../../types';

interface ReceiveStockDialogProps {
  isOpen: boolean;
  close: () => void;
  onSaved: (m: Medicine) => void;
  medicine: Medicine | null;
}

const ReceiveStockDialog = ({ isOpen, close, onSaved, medicine }: ReceiveStockDialogProps) => {
  const [form, setForm] = useState({ batchNo: '', expiryDate: '', quantity: '', purchaseCost: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [unit, setUnit] = useState<QtyUnit>('unit');

  useEffect(() => {
    if (!isOpen || !medicine) return;
    setErrors({});
    setUnit('unit');
    setForm({ batchNo: '', expiryDate: '', quantity: '', purchaseCost: String(medicine.purchaseCost), note: '' });
  }, [isOpen, medicine]);

  if (!medicine) return null;
  const box = hasBox(medicine) ? medicine.packSize! : 0;
  const inBoxes = !!box && unit === 'box';
  const units = Number(form.quantity) * (inBoxes ? box : 1);
  // Switching keeps the cost meaning the same: per unit <-> per box.
  const switchUnit = (u: QtyUnit) => {
    if (u === unit) return;
    const c = form.purchaseCost === '' ? '' : Number(form.purchaseCost);
    const cost = c === '' ? '' : String(Math.round((u === 'box' ? c * box : c / box) * 10000) / 10000);
    setUnit(u);
    setForm((f) => ({ ...f, purchaseCost: cost }));
  };

  const existing = medicine.batches.find(
    (b) => form.batchNo && b.batchNo.toLowerCase() === form.batchNo.trim().toLowerCase(),
  );

  const handleSave = async () => {
    const e: Record<string, string> = {};
    if (!form.batchNo.trim()) e.batchNo = 'Required';
    if (!form.expiryDate) e.expiryDate = 'Required';
    else if (form.expiryDate < todayISO()) e.expiryDate = 'Expired stock cannot be received';
    if (!Number.isInteger(Number(form.quantity)) || Number(form.quantity) <= 0)
      e.quantity = 'Enter a whole number above 0';
    if (form.purchaseCost !== '' && Number(form.purchaseCost) < 0) e.purchaseCost = 'Enter 0 or more';
    setErrors(e);
    if (Object.keys(e).length || saving) return;

    setSaving(true);
    const res = await receiveStock(medicine.id, {
      batchNo: form.batchNo.trim(),
      expiryDate: form.expiryDate,
      quantity: Number(form.quantity),
      unit: inBoxes ? 'box' : 'unit',
      purchaseCost: form.purchaseCost === '' ? undefined : Number(form.purchaseCost),
      note: form.note,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(
      inBoxes ? `${form.quantity} box (${units} units) added to ${medicine.name}` : `${form.quantity} unit(s) added to ${medicine.name}`,
    );
    onSaved(res.data);
  };

  const input = (k: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label">{label}</label>
      <input
        className={`input ${errors[k] ? 'input-error' : ''}`}
        value={form[k]}
        onChange={(ev) => setForm({ ...form, [k]: ev.target.value })}
        {...props}
      />
      {errors[k] && <p className="field-error">{errors[k]}</p>}
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title="Receive stock"
      subtitle={`${medicineLabel(medicine)} · ${medicine.company} · currently ${medicine.availableQty} available${
        box ? ` (${packText(medicine.availableQty, box)}, box of ${box})` : ''
      }`}
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Add to stock'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {input('batchNo', 'Batch number *', { autoFocus: true })}
        {input('expiryDate', 'Expiry date *', { type: 'date', min: todayISO() })}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="label !mb-0" htmlFor="rs-qty">
              {inBoxes ? 'Quantity received (boxes) *' : 'Quantity received (units) *'}
            </label>
            {box ? <UnitToggle size="sm" value={unit} onChange={switchUnit} packSize={box} label={medicine.name} /> : null}
          </div>
          <input
            id="rs-qty"
            className={`input ${errors.quantity ? 'input-error' : ''}`}
            value={form.quantity}
            onChange={(ev) => setForm({ ...form, quantity: ev.target.value })}
            type="number"
            min={1}
            step={1}
          />
          {errors.quantity && <p className="field-error">{errors.quantity}</p>}
        </div>
        {input('purchaseCost', inBoxes ? 'Purchase cost per box' : 'Purchase cost per unit', { type: 'number', min: 0, step: '0.01' })}
      </div>
      {inBoxes && units > 0 && (
        <p className="mt-2 text-xs text-body">
          = {units} units
          {form.purchaseCost !== '' && <> at {(Number(form.purchaseCost) / box).toFixed(2)} per unit</>}
        </p>
      )}
      {existing && (
        <p className="mt-3 rounded-md bg-meta-5/10 px-3 py-2 text-xs text-meta-5">
          Batch {existing.batchNo} already has {existing.quantity} unit(s) (expiry {existing.expiryDate}).
          The quantity will be added to it; the expiry date must match.
        </p>
      )}
      <div className="mt-4">
        <label className="label">Note</label>
        <input
          className="input"
          placeholder="Supplier, invoice no., etc."
          value={form.note}
          onChange={(ev) => setForm({ ...form, note: ev.target.value })}
        />
      </div>
    </Modal>
  );
};

export default ReceiveStockDialog;
