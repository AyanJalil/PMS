import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import Modal from '../../components/Dialog/Modal';
import SelectMenu from '../../components/SelectMenu';
import SuggestInput from '../../components/SuggestInput';
import UnitToggle, { type QtyUnit } from '../../components/UnitToggle';
import { DOSAGE_FORMS } from '../../constants';
import { createMedicine, getMedicines, updateMedicine } from '../../services/medicines';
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
  packSize: string;
  packPrice: string;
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
  packSize: '',
  packPrice: '',
  minStock: '10',
  batchNo: '',
  expiryDate: '',
  quantity: '',
};

const MedicineDialog = ({ isOpen, close, onSaved, medicine }: MedicineDialogProps) => {
  const [form, setForm] = useState<Form>(empty);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [saving, setSaving] = useState(false);
  const [openUnit, setOpenUnit] = useState<QtyUnit>('unit');
  // Formulas already in the inventory, offered while typing (one spelling each).
  const [formulas, setFormulas] = useState<string[]>([]);
  const isEdit = !!medicine;

  useEffect(() => {
    if (!isOpen) return;
    getMedicines().then((res) => {
      if (!res.success) return;
      const seen = new Map<string, string>();
      for (const m of res.data) {
        const f = m.formula?.trim();
        if (f && !seen.has(f.toLowerCase())) seen.set(f.toLowerCase(), f);
      }
      setFormulas([...seen.values()].sort((a, b) => a.localeCompare(b)));
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setOpenUnit('unit');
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
            packSize: medicine.packSize && medicine.packSize >= 2 ? String(medicine.packSize) : '',
            packPrice: medicine.packPrice != null ? String(medicine.packPrice) : '',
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
    if (form.packSize !== '') {
      const n = Number(form.packSize);
      if (!Number.isInteger(n) || n < 2 || n > 10000) e.packSize = 'A whole number from 2 to 10000, or empty';
    }
    if (form.packPrice !== '') {
      if (!boxSize) e.packPrice = 'Set units per box first';
      else if (!(Number(form.packPrice) > 0)) e.packPrice = 'Enter a price above 0, or leave empty';
    }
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
      packSize: boxSize,
      packPrice: boxSize && form.packPrice !== '' ? Number(form.packPrice) : null,
      minStock: Number(form.minStock),
      ...(!isEdit && form.batchNo
        ? {
            openingBatch: {
              batchNo: form.batchNo.trim(),
              expiryDate: form.expiryDate,
              quantity: Number(form.quantity),
              unit: boxSize ? openUnit : 'unit',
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
      <label className="label truncate" title={label}>{label}</label>
      <input className={`input ${errors[k] ? 'input-error' : ''}`} value={form[k]} onChange={set(k)} {...props} />
      {errors[k] && <p className="field-error">{errors[k]}</p>}
    </div>
  );

  // Units per box when valid (0: sold in units only).
  const boxSize = (() => {
    const n = Number(form.packSize);
    return form.packSize !== '' && Number.isInteger(n) && n >= 2 && n <= 10000 ? n : 0;
  })();
  const autoBox = boxSize && form.salePrice !== '' ? boxSize * Number(form.salePrice) : null;
  const boxPrice = boxSize ? (form.packPrice !== '' ? Number(form.packPrice) : autoBox) : null;
  const boxCost = boxSize && form.purchaseCost !== '' ? boxSize * Number(form.purchaseCost) : null;

  const margin =
    Number(form.salePrice) > 0 && form.purchaseCost !== ''
      ? ((Number(form.salePrice) - Number(form.purchaseCost)) / Number(form.salePrice)) * 100
      : null;

  const priceChanged =
    isEdit &&
    (Number(form.salePrice) !== medicine!.salePrice ||
      Number(form.purchaseCost) !== medicine!.purchaseCost ||
      (boxSize && form.packPrice !== '' ? Number(form.packPrice) : null) !== (medicine!.packPrice ?? null));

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
        <div>
          <label className="label">Formula / generic composition *</label>
          <SuggestInput
            className={`input ${errors.formula ? 'input-error' : ''}`}
            value={form.formula}
            onChange={(v) => setForm((f) => ({ ...f, formula: v }))}
            suggestions={formulas}
            placeholder="e.g. Paracetamol: type to pick one used before"
          />
          {errors.formula && <p className="field-error">{errors.formula}</p>}
        </div>
        {field('strength', 'Strength', { placeholder: 'e.g. 500mg' })}
        <div>
          <label className="label">Dosage form</label>
          <SelectMenu
            aria-label="Dosage form"
            value={form.dosageForm}
            onChange={(v) => setForm((f) => ({ ...f, dosageForm: v }))}
            options={[{ value: '', label: 'Not set' }, ...DOSAGE_FORMS.map((f) => ({ value: f as string, label: f }))]}
          />
        </div>
      </div>

      <h4 className="mb-3 mt-6 text-sm font-semibold text-black dark:text-white">Prices & stock level</h4>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {field('purchaseCost', 'Purchase cost (per unit) *', { type: 'number', min: 0, step: '0.01' })}
        {field('salePrice', 'Sale price (per unit) *', { type: 'number', min: 0, step: '0.01' })}
        {field('minStock', 'Reorder level (min. stock) *', { type: 'number', min: 0, step: 1, title: 'Minimum stock: below this it shows as low stock' })}
      </div>
      {margin !== null && (
        <p className={`mt-2 text-xs ${margin < 0 ? 'text-danger' : 'text-body'}`}>
          Margin {margin.toFixed(1)}% ({formatMoney(Number(form.salePrice) - Number(form.purchaseCost))} per unit)
        </p>
      )}
      <h4 className="mb-1 mt-6 text-sm font-semibold text-black dark:text-white">Box (optional)</h4>
      <p className="mb-3 text-xs text-body">
        Fill this in to sell, order and receive it by the box too. Stock is still counted in units.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {field('packSize', 'Units per box', { type: 'number', min: 2, step: 1, placeholder: 'e.g. 10' })}
        <div>
          <label className="label">Box sale price</label>
          <input
            className={`input ${errors.packPrice ? 'input-error' : ''}`}
            type="number"
            min={0}
            step="0.01"
            value={form.packPrice}
            onChange={set('packPrice')}
            disabled={!boxSize}
            placeholder={
              !boxSize ? 'Set units per box first' : autoBox != null ? `${autoBox.toFixed(2)} (units × price)` : 'Empty: units × price'
            }
          />
          {errors.packPrice && <p className="field-error">{errors.packPrice}</p>}
        </div>
        {/* Sits beside the inputs (below their labels), not under them */}
        <div className="flex items-center text-xs text-body sm:mt-[26px] sm:min-h-[44px]">
          {boxSize ? (
            <p>
              1 box = {boxSize} units
              {boxPrice != null ? (
                <>
                  {' '}· sells for <span className="font-medium text-black dark:text-white">{formatMoney(boxPrice)}</span>
                </>
              ) : (
                ' · set the sale price'
              )}
              {boxCost != null && <> · costs {formatMoney(boxCost)}</>}
              {boxPrice != null && boxCost != null && boxPrice < boxCost && (
                <span className="block text-danger">The box sells for less than it costs</span>
              )}
            </p>
          ) : (
            <p>Empty: sold in units only.</p>
          )}
        </div>
      </div>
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
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="label !mb-0 truncate">{boxSize && openUnit === 'box' ? 'Boxes' : 'Quantity'}</label>
                {boxSize ? <UnitToggle size="sm" value={openUnit} onChange={setOpenUnit} packSize={boxSize} label="opening stock" /> : null}
              </div>
              <input
                className={`input ${errors.quantity ? 'input-error' : ''}`}
                value={form.quantity}
                onChange={set('quantity')}
                type="number"
                min={1}
                step={1}
                aria-label="Opening quantity"
              />
              {errors.quantity && <p className="field-error">{errors.quantity}</p>}
              {boxSize && openUnit === 'box' && Number(form.quantity) > 0 && !errors.quantity ? (
                <p className="mt-1 text-xs text-body">= {Number(form.quantity) * boxSize} units</p>
              ) : null}
            </div>
          </div>
        </>
      )}
    </Modal>
  );
};

export default MedicineDialog;
