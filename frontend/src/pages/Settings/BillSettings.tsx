import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { PrinterIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import InvoiceSheet from '../../components/InvoiceSheet';
import Loader from '../../common/Loader';
import useStore from '../../store/store';
import { RECEIPT_DEFAULTS } from '../../constants';
import { getReceiptSettings, updateReceiptSettings } from '../../services/settings';
import { formatDateTime } from '../../utils/common';
import type { ReceiptSettings, Sale } from '../../types';
import LogoField from './LogoField';
import BillLayoutEditor from './BillLayoutEditor';
import { normalizeLayout } from '../../utils/billLayout';

// Admin: the text printed on every sale bill, with a live preview of the bill.

type Form = Omit<ReceiptSettings, 'updatedAt' | 'updatedBy'>;
type TextKey = Exclude<keyof Form, 'showBatch' | 'maxDiscountPercent' | 'logo' | 'layout'>;

const FIELDS: { key: TextKey; label: string; hint: string; max: number; rows?: number }[] = [
  { key: 'name', label: 'Shop name *', hint: 'Big heading at the top of the bill', max: 40 },
  { key: 'address', label: 'Address', hint: 'Press Enter for a new line', max: 150, rows: 2 },
  { key: 'phone', label: 'Phone', hint: 'Printed as “PHONE : …”', max: 60 },
  { key: 'licence', label: 'Extra line under the phone', hint: 'e.g. Drug Licence No, NTN or GST number', max: 80 },
  { key: 'footer', label: 'Thank-you line', hint: 'Centred at the bottom', max: 80 },
  { key: 'footerNote', label: 'Small note at the bottom', hint: 'e.g. return policy, timings', max: 120, rows: 2 },
];

const pick = (r: ReceiptSettings): Form => ({
  name: r.name,
  address: r.address,
  phone: r.phone,
  licence: r.licence,
  footer: r.footer,
  footerNote: r.footerNote,
  showBatch: r.showBatch,
  logo: r.logo ?? '',
  layout: normalizeLayout(r.layout),
  maxDiscountPercent: r.maxDiscountPercent ?? 10,
});

// A made-up bill for the preview only.
const SAMPLE: Sale = {
  id: 'preview',
  invoiceNo: 'INV-0001',
  createdAt: new Date().toISOString(),
  patient: { id: 'p', name: 'Ahmed Ali', phone: '0300-0000000' },
  doctor: { id: 'd', name: 'Dr. Sample' },
  soldBy: { id: 'u', name: 'Pharmacist' },
  type: 'counter',
  subTotal: 460,
  discount: 23,
  discountPercent: 5,
  grandTotal: 437,
  payment: { cash: 500, change: 63 },
  items: [
    { medicineId: 'a', medicineName: 'Panadol', strength: '500mg', dosageForm: 'Tablet', company: '', formula: '', quantity: 20, unitPrice: 3, lineTotal: 60, batches: [{ batchNo: 'PN2601', expiryDate: '', quantity: 20 }] },
    { medicineId: 'b', medicineName: 'Augmentin', strength: '625mg', dosageForm: 'Tablet', company: '', formula: '', quantity: 6, unitPrice: 50, lineTotal: 300, batches: [{ batchNo: 'AG2512', expiryDate: '', quantity: 6 }] },
    { medicineId: 'c', medicineName: 'Ventolin', dosageForm: 'Syrup', company: '', formula: '', quantity: 1, unitPrice: 100, lineTotal: 100, batches: [{ batchNo: 'VT2603', expiryDate: '', quantity: 1 }] },
  ],
};

const BillSettings = () => {
  const setReceipt = useStore((s) => s.setReceipt);
  const [saved, setSaved] = useState<ReceiptSettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getReceiptSettings().then((res) => {
      if (!res.success) return toast.error(res.message);
      setSaved(res.data);
      setForm(pick(res.data));
    });
  }, []);

  const changed = useMemo(
    () => !!form && !!saved && JSON.stringify(form) !== JSON.stringify(pick(saved)),
    [form, saved],
  );

  if (!form || !saved) return <Loader fullScreen={false} />;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const nameMissing = !form.name.trim();
  const maxBad =
    !Number.isFinite(form.maxDiscountPercent) || form.maxDiscountPercent < 0 || form.maxDiscountPercent > 100;

  const save = async () => {
    if (nameMissing) return toast.error('Shop name is required');
    if (maxBad) return toast.error('Highest discount must be between 0 and 100%');
    setSaving(true);
    const res = await updateReceiptSettings(form);
    setSaving(false);
    if (!res.success) return toast.error(res.message);
    toast.success(res.message ?? 'Bill settings saved');
    setSaved(res.data);
    setForm(pick(res.data));
    setReceipt(res.data);
  };

  return (
    <>
      <Breadcrumb
        pageName="Bill Settings"
        subtitle="The logo and text printed on every sale bill, and the highest POS discount. The preview on the right is the printed size."
        actions={
          <button className="btn-outline" onClick={() => window.print()}>
            <PrinterIcon className="h-4 w-4" /> Test print
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="no-print card flex flex-col gap-4 p-6">
          <LogoField value={form.logo} onChange={(v) => set('logo', v)} />
          {FIELDS.map(({ key, label, hint, max, rows }) => {
            const value = form[key];
            const props = {
              className: `input ${key === 'name' && nameMissing ? 'input-error' : ''}`,
              value,
              maxLength: max,
              onChange: (e: { target: { value: string } }) => set(key, e.target.value),
            };
            return (
              <div key={key}>
                <div className="flex items-baseline justify-between gap-2">
                  <label className="label">{label}</label>
                  <span className="text-xs text-bodydark2">
                    {value.length}/{max}
                  </span>
                </div>
                {rows ? <textarea rows={rows} {...props} /> : <input {...props} />}
                <p className="mt-1 text-xs text-body">{hint}</p>
              </div>
            );
          })}

          <BillLayoutEditor value={form.layout} onChange={(v) => set('layout', v)} />

          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-stroke p-3 dark:border-strokedark">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={form.showBatch}
              onChange={(e) => set('showBatch', e.target.checked)}
            />
            <span>
              <span className="block font-medium text-black dark:text-white">
                Show batch numbers
              </span>
              <span className="block text-xs text-body">
                A small line under each medicine
              </span>
            </span>
          </label>

          <div>
            <label className="label" htmlFor="max-discount">
              Highest discount at the POS (%)
            </label>
            <input
              id="max-discount"
              type="number"
              min={0}
              max={100}
              step="any"
              className={`input max-w-40 ${maxBad ? 'input-error' : ''}`}
              value={Number.isFinite(form.maxDiscountPercent) ? form.maxDiscountPercent : ''}
              onChange={(e) => set('maxDiscountPercent', e.target.value === '' ? NaN : Number(e.target.value))}
            />
            <p className="mt-1 text-xs text-body">
              A sale cannot get more discount than this share of its bill. 0 turns discounts off.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stroke pt-4 dark:border-strokedark">
            <p className="text-xs text-body">
              {saved.updatedAt
                ? `Last saved ${formatDateTime(saved.updatedAt)}${saved.updatedBy ? ` by ${saved.updatedBy.name}` : ''}`
                : 'Not changed yet: the default text is used.'}
            </p>
            <div className="flex gap-3">
              <button
                className="btn-outline"
                onClick={() => setForm({ ...RECEIPT_DEFAULTS, name: form.name, logo: form.logo, layout: form.layout, maxDiscountPercent: form.maxDiscountPercent })}
                type="button"
              >
                Default text
              </button>
              <button
                className="btn-outline"
                onClick={() => setForm(pick(saved))}
                disabled={!changed || saving}
              >
                Undo changes
              </button>
              <button
                className="btn-primary"
                onClick={save}
                disabled={!changed || saving || nameMissing || maxBad}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        <div>
          <p className="no-print mb-2 text-sm font-semibold text-black dark:text-white">
            Preview {changed && <span className="font-normal text-warning">(not saved yet)</span>}
          </p>
          <div className="lg:sticky lg:top-24">
            <InvoiceSheet sale={SAMPLE} receipt={{ ...saved, ...form }} />
          </div>
        </div>
      </div>
    </>
  );
};

export default BillSettings;
