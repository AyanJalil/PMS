import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import Modal from '../../components/Dialog/Modal';
import { DOSAGE_FORMS } from '../../constants';
import { createMedicine, updateMedicine } from '../../services/medicines';
import { formatMoney, todayISO } from '../../utils/common';
import type { Medicine } from '../../types';

interface MedicineDialogProps {
  isOpen: boolean;
  close: () => void;
  onSaved: (m: Medicine) => void;
  medicine?: Medicine | null; // edit when given
}

type Form = {
  name: string;
  brandName: string;
  company: string;
  formula: string;
  strength: string;
  dosageForm: string;
  purchaseCost: string;
  salePrice: string;
  minStock: string;
  batchNo: string;
  expiryDate: string;
  quantity: string;
};

const empty: Form = {
  name: '',
  brandName: '',
  company: '',
  formula: '',
  strength: '',
  dosageForm: 'Tablet',
  purchaseCost: '',
  salePrice: '',
  minStock: '10',
  batchNo: '',
  expiryDate: '',
  quantity: '',
};

const MedicineDialog = ({ isOpen, close, onSaved, medicine }: MedicineDialogProps) => {
  const [form, setForm] = useState<Form>(empty);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [saving, setSaving] = useState(false);
  const isEdit = !!medicine;

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setForm(
      medicine
        ? {
            ...empty,
            name: medicine.name,
            brandName: medicine.brandName ?? '',
            company: medicine.company,
            formula: medicine.formula,
            strength: medicine.strength ?? '',
            dosageForm: medicine.dosageForm ?? '',
            purchaseCost: String(medicine.purchaseCost),
            salePrice: String(medicine.salePrice),
            minStock: String(medicine.minStock),
          }
        : empty,
    );
  }, [isOpen, medicine]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const validate = () => {
    const e: typeof errors = {};
    if (!form.name.trim()) e.name = 'Required';
    if (!form.company.trim()) e.company = 'Required';
    if (!form.formula.trim()) e.formula = 'Required';
    if (form.purchaseCost === '' || Number(form.purchaseCost) < 0) e.purchaseCost = 'Enter a cost of 0 or more';
    if (form.salePrice === '' || Number(form.salePrice) < 0) e.salePrice = 'Enter a price of 0 or more';
    if (form.minStock === '' || Number(form.minStock) < 0) e.minStock = 'Enter 0 or more';
    if (!isEdit) {
      const anyStock = form.batchNo || form.expiryDate || form.quantity;
      if (anyStock) {
        if (!form.batchNo.trim()) e.batchNo = 'Required with opening stock';
        if (!form.expiryDate) e.expiryDate = 'Required with opening stock';
        else if (form.expiryDate < todayISO()) e.expiryDate = 'This date has already passed';
        if (!Number.isInteger(Number(form.quantity)) || Number(form.quantity) <= 0)
          e.quantity = 'Enter a whole number above 0';
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || saving) return;
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      brandName: form.brandName.trim(),
      company: form.company.trim(),
      formula: form.formula.trim(),
      strength: form.strength.trim(),
      dosageForm: form.dosageForm as any,
      purchaseCost: Number(form.purchaseCost),
      salePrice: Number(form.salePrice),
      minStock: Number(form.minStock),
      ...(!isEdit && form.batchNo
        ? {
            openingBatch: {
              batchNo: form.batchNo.trim(),
              expiryDate: form.expiryDate,
              quantity: Number(form.quantity),
            },
          }
        : {}),
    };
    const res = isEdit
      ? await updateMedicine(medicine!.id, payload)
      : await createMedicine(payload);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(isEdit ? 'Medicine updated' : 'Medicine added');
    onSaved(res.data);
  };

  const field = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label className="label">{label}</label>
      <input className={`input ${errors[k] ? 'input-error' : ''}`} value={form[k]} onChange={set(k)} {...props} />
      {errors[k] && <p className="field-error">{errors[k]}</p>}
    </div>
  );

  const margin =
    Number(form.salePrice) > 0 && form.purchaseCost !== ''
      ? ((Number(form.salePrice) - Number(form.purchaseCost)) / Number(form.salePrice)) * 100
      : null;

  const priceChanged =
    isEdit &&
    (Number(form.salePrice) !== medicine!.salePrice ||
      Number(form.purchaseCost) !== medicine!.purchaseCost);

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      size="lg"
      title={isEdit ? `Edit ${medicine!.name}` : 'Add medicine'}
      subtitle={isEdit ? undefined : 'Medicine details, prices and (optionally) the first stock batch'}
      footer={
        <>
          <button className="btn-outline" onClick={close}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add medicine'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {field('name', 'Medicine name *', { autoFocus: true })}
        {field('brandName', 'Brand / trade name')}
        {field('company', 'Company / manufacturer *')}
        {field('formula', 'Formula / generic composition *', { placeholder: 'e.g. Paracetamol' })}
        {field('strength', 'Strength', { placeholder: 'e.g. 500mg' })}
        <div>
          <label className="label">Dosage form</label>
          <select className="input" value={form.dosageForm} onChange={set('dosageForm')}>
            <option value="">—</option>
            {DOSAGE_FORMS.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </div>
      </div>

      <h4 className="mb-3 mt-6 text-sm font-semibold text-black dark:text-white">Prices & stock level</h4>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {field('purchaseCost', 'Purchase cost (per unit) *', { type: 'number', min: 0, step: '0.01' })}
        {field('salePrice', 'Sale price (per unit) *', { type: 'number', min: 0, step: '0.01' })}
        {field('minStock', 'Minimum stock / reorder level *', { type: 'number', min: 0, step: 1 })}
      </div>
      {margin !== null && (
        <p className={`mt-2 text-xs ${margin < 0 ? 'text-danger' : 'text-body'}`}>
          Margin {margin.toFixed(1)}% ({formatMoney(Number(form.salePrice) - Number(form.purchaseCost))} per unit)
        </p>
      )}
      {priceChanged && (
        <p className="mt-2 rounded-md bg-meta-5/10 px-3 py-2 text-xs text-meta-5">
          New prices apply to new sales only. Invoices already issued keep the price charged at the time.
        </p>
      )}

      {!isEdit && (
        <>
          <h4 className="mb-1 mt-6 text-sm font-semibold text-black dark:text-white">Opening stock (optional)</h4>
          <p className="mb-3 text-xs text-body">Leave empty to add stock later with “Receive stock”.</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {field('batchNo', 'Batch number')}
            {field('expiryDate', 'Expiry date', { type: 'date', min: todayISO() })}
            {field('quantity', 'Quantity (units)', { type: 'number', min: 1, step: 1 })}
          </div>
        </>
      )}
    </Modal>
  );
};

export default MedicineDialog;
