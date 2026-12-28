import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import Modal from './Modal';
import { createPatient, updatePatient } from '../../services/patients';
import type { Patient, PatientPayload } from '../../types';

interface PatientDialogProps {
  isOpen: boolean;
  close: () => void;
  onSaved: (patient: Patient) => void;
  patient?: Patient | null; // edit when given
  initialName?: string;
}

const empty: PatientPayload = { name: '', phone: '', identifier: '' };

const PatientDialog = ({ isOpen, close, onSaved, patient, initialName }: PatientDialogProps) => {
  const [form, setForm] = useState<PatientPayload>(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setForm(
      patient
        ? { name: patient.name, phone: patient.phone, identifier: patient.identifier ?? '' }
        : { ...empty, name: initialName ?? '' },
    );
  }, [isOpen, patient, initialName]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Patient name is required';
    if (!form.phone.trim()) e.phone = 'Contact number is required';
    else if (!/^[0-9+\-\s()]{7,20}$/.test(form.phone.trim()))
      e.phone = 'Enter a valid contact number';
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || saving) return;
    setSaving(true);
    const res = patient
      ? await updatePatient(patient.id, form)
      : await createPatient(form);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(patient ? 'Patient updated' : 'Patient added');
    onSaved(res.data);
  };

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={patient ? 'Edit patient' : 'New patient'}
      size="sm"
      footer={
        <>
          <button className="btn-outline" onClick={close}>
            Cancel
          </button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save patient'}
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          handleSave();
        }}
      >
        <div>
          <label className="label">Patient name *</label>
          <input
            className={`input ${errors.name ? 'input-error' : ''}`}
            value={form.name}
            autoFocus
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {errors.name && <p className="field-error">{errors.name}</p>}
        </div>
        <div>
          <label className="label">Contact number *</label>
          <input
            className={`input ${errors.phone ? 'input-error' : ''}`}
            value={form.phone}
            placeholder="03xx-xxxxxxx"
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          {errors.phone && <p className="field-error">{errors.phone}</p>}
        </div>
        <div>
          <label className="label">Patient ID / MR number (optional)</label>
          <input
            className="input"
            value={form.identifier}
            onChange={(e) => setForm({ ...form, identifier: e.target.value })}
          />
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
};

export default PatientDialog;
