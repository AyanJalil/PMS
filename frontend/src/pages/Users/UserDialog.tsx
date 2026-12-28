import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import { ROLE } from '../../constants';
import { createUser, updateUser } from '../../services/users';
import type { ManagedUser, UserRole } from '../../types';

interface UserDialogProps {
  isOpen: boolean;
  close: () => void;
  onSaved: () => void;
  user?: ManagedUser | null; // edit when given
  isSelf?: boolean;
}

const ROLES = Object.keys(ROLE) as UserRole[];
const MIN_PASSWORD = 6;

type Form = { name: string; email: string; role: UserRole; isActive: boolean; password: string };
const empty: Form = { name: '', email: '', role: 'doctor', isActive: true, password: '' };

const UserDialog = ({ isOpen, close, onSaved, user, isSelf = false }: UserDialogProps) => {
  const [form, setForm] = useState<Form>(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setShowPassword(false);
    setForm(
      user
        ? { name: user.name, email: user.email, role: user.role, isActive: user.isActive, password: '' }
        : empty,
    );
  }, [isOpen, user]);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'Name is required';
    if (!form.email.trim()) e.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = 'Enter a valid email';
    if (!user && form.password.length < MIN_PASSWORD)
      e.password = `Password must be at least ${MIN_PASSWORD} characters`;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || saving) return;
    setSaving(true);
    const payload = { name: form.name.trim(), email: form.email.trim(), role: form.role };
    const res = user
      ? await updateUser(user.id, { ...payload, isActive: form.isActive })
      : await createUser({ ...payload, password: form.password });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(user ? 'User updated' : `${ROLE[form.role].label} account created`);
    onSaved();
  };

  const accessChanging = !!user && (form.role !== user.role || (user.isActive && !form.isActive));

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={user ? 'Edit user' : 'Add user'}
      size="sm"
      footer={
        <>
          <button className="btn-outline" onClick={close}>
            Cancel
          </button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : user ? 'Save changes' : 'Create account'}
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
          <label className="label">Full name *</label>
          <input
            className={`input ${errors.name ? 'input-error' : ''}`}
            value={form.name}
            placeholder="e.g. Dr. Ali Raza"
            autoFocus
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {errors.name && <p className="field-error">{errors.name}</p>}
        </div>
        <div>
          <label className="label">Email (used to sign in) *</label>
          <input
            type="email"
            className={`input ${errors.email ? 'input-error' : ''}`}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          {errors.email && <p className="field-error">{errors.email}</p>}
        </div>

        <div>
          <label className="label">Role *</label>
          <div className="flex flex-col gap-2">
            {ROLES.map((r) => (
              <label
                key={r}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${
                  form.role === r
                    ? 'border-primary bg-primary-light/40'
                    : 'border-stroke dark:border-strokedark'
                } ${isSelf ? 'cursor-not-allowed opacity-60' : ''}`}
              >
                <input
                  type="radio"
                  name="role"
                  className="mt-0.5 accent-primary"
                  checked={form.role === r}
                  disabled={isSelf}
                  onChange={() => setForm({ ...form, role: r })}
                />
                <span>
                  <span className="block font-medium text-black dark:text-white">{ROLE[r].label}</span>
                  <span className="block text-xs text-body">{ROLE[r].description}</span>
                </span>
              </label>
            ))}
          </div>
          {isSelf && <p className="mt-1 text-xs text-body">You cannot change your own role.</p>}
        </div>

        {!user && (
          <div>
            <label className="label">Password *</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                className={`input pr-10 ${errors.password ? 'input-error' : ''}`}
                value={form.password}
                autoComplete="new-password"
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-bodydark2"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
              </button>
            </div>
            {errors.password ? (
              <p className="field-error">{errors.password}</p>
            ) : (
              <p className="mt-1 text-xs text-body">At least {MIN_PASSWORD} characters. Share it with the user.</p>
            )}
          </div>
        )}

        {user && (
          <label className={`flex items-center gap-3 text-sm ${isSelf ? 'opacity-60' : 'cursor-pointer'}`}>
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={form.isActive}
              disabled={isSelf}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            <span>
              <span className="font-medium text-black dark:text-white">Account active</span>
              <span className="block text-xs text-body">
                {isSelf ? 'You cannot disable your own account.' : 'A disabled user cannot sign in.'}
              </span>
            </span>
          </label>
        )}

        {accessChanging && (
          <p className="rounded-md bg-warning/10 px-3 py-2 text-xs text-[#B45309]">
            {user?.name} will be signed out and must sign in again.
          </p>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
};

export default UserDialog;
