import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import CompanyPicker from '../../components/CompanyPicker';
import { ROLE } from '../../constants';
import { createUser, updateUser } from '../../services/users';
import type { ManagedUser, UserRole } from '../../types';

interface UserDialogProps {
  isOpen: boolean;
  close: () => void;
  onSaved: () => void;
  user?: ManagedUser | null; // edit when given
  isSelf?: boolean;
  // Add an account of this role only (no role picker), e.g. from Vendors.
  fixedRole?: UserRole;
}

// Vendors are added and managed on the Vendors page, not here.
const STAFF_ROLES = (Object.keys(ROLE) as UserRole[]).filter((r) => r !== 'vendor');
const MIN_PASSWORD = 6;

type Form = { name: string; email: string; role: UserRole; isActive: boolean; password: string; companies: string[] };
const empty: Form = { name: '', email: '', role: 'doctor', isActive: true, password: '', companies: [] };

const UserDialog = ({ isOpen, close, onSaved, user, isSelf = false, fixedRole }: UserDialogProps) => {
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
        ? { name: user.name, email: user.email, role: user.role, isActive: user.isActive, password: '', companies: [] }
        : { ...empty, role: fixedRole ?? empty.role },
    );
  }, [isOpen, user, fixedRole]);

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

  // The role is picked only when adding a staff account: an existing user
  // keeps theirs, and staff cannot be turned into a vendor.
  const lockedRole: UserRole | undefined = fixedRole ?? user?.role;
  const newVendor = !user && form.role === 'vendor';

  const handleSave = async () => {
    if (!validate() || saving) return;
    setSaving(true);
    // Editing: the email and role stay as they are (they cannot be changed).
    const payload = user
      ? { name: form.name.trim(), email: user.email, role: user.role }
      : { name: form.name.trim(), email: form.email.trim(), role: form.role };
    const res = user
      ? await updateUser(user.id, { ...payload, isActive: form.isActive })
      : await createUser({ ...payload, password: form.password, ...(newVendor ? { companies: form.companies } : {}) });
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(user ? 'User updated' : `${ROLE[form.role].label} account created`);
    onSaved();
  };

  const accessChanging = !!user && user.isActive && !form.isActive;

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={user ? (fixedRole ? `Edit ${ROLE[fixedRole].label.toLowerCase()}` : 'Edit user') : fixedRole ? `Add ${ROLE[fixedRole].label.toLowerCase()}` : 'Add user'}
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
            placeholder={fixedRole === 'vendor' ? 'e.g. Medi Supplies Co.' : 'e.g. Dr. Ali Raza'}
            autoFocus
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {errors.name && <p className="field-error">{errors.name}</p>}
        </div>
        <div>
          <label className="label">Email (used to sign in){user ? '' : ' *'}</label>
          <input
            type="email"
            className={`input ${errors.email ? 'input-error' : ''} ${user ? 'cursor-not-allowed bg-gray-2 text-body dark:bg-meta-4' : ''}`}
            value={form.email}
            disabled={!!user}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          {errors.email ? (
            <p className="field-error">{errors.email}</p>
          ) : (
            user && <p className="mt-1 text-xs text-body">The email cannot be changed.</p>
          )}
        </div>

        {!lockedRole && (
        <div>
          <label className="label">Role *</label>
          <div className="flex flex-col gap-2">
            {STAFF_ROLES.map((r) => (
              <label
                key={r}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${
                  form.role === r
                    ? 'border-primary bg-primary-light/40'
                    : 'border-stroke dark:border-strokedark'
                }`}
              >
                <input
                  type="radio"
                  name="role"
                  className="mt-0.5 accent-primary"
                  checked={form.role === r}
                  onChange={() => setForm({ ...form, role: r })}
                />
                <span>
                  <span className="block font-medium text-black dark:text-white">{ROLE[r].label}</span>
                  <span className="block text-xs text-body">{ROLE[r].description}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        )}

        {user && (
          <div>
            <span className="label">Role</span>
            <span className={`badge ${ROLE[user.role].className}`}>{ROLE[user.role].label}</span>
            <span className="mt-1 block text-xs text-body">The role cannot be changed.</span>
          </div>
        )}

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

        {newVendor && (
          <div>
            <label className="label">Companies</label>
            <CompanyPicker list={form.companies} onChange={(companies) => setForm((f) => ({ ...f, companies }))} />
            <p className="mt-1 text-xs text-body">
              This vendor can be picked for every medicine of these companies. You can change them later on the vendor's page.
            </p>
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
