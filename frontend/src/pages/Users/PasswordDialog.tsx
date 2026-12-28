import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { EyeIcon, EyeSlashIcon } from '@heroicons/react/24/outline';
import Modal from '../../components/Dialog/Modal';
import { setUserPassword } from '../../services/users';
import type { ManagedUser } from '../../types';

interface PasswordDialogProps {
  user: ManagedUser | null;
  close: () => void;
  isSelf?: boolean;
}

const MIN_PASSWORD = 6;

const PasswordDialog = ({ user, close, isSelf = false }: PasswordDialogProps) => {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPassword('');
    setConfirm('');
    setShow(false);
    setError('');
  }, [user]);

  const handleSave = async () => {
    if (!user || saving) return;
    if (password.length < MIN_PASSWORD) return setError(`Password must be at least ${MIN_PASSWORD} characters`);
    if (password !== confirm) return setError('Passwords do not match');
    setSaving(true);
    const res = await setUserPassword(user.id, password);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(`Password changed for ${user.name}`);
    close();
  };

  return (
    <Modal
      isOpen={!!user}
      close={close}
      title="Set new password"
      size="sm"
      footer={
        <>
          <button className="btn-outline" onClick={close}>
            Cancel
          </button>
          <button className="btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Change password'}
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
        <p className="text-sm text-body">
          New password for <span className="font-medium text-black dark:text-white">{user?.name}</span> ({user?.email}).{' '}
          {isSelf ? 'Your other devices will be signed out.' : 'They will be signed out everywhere.'}
        </p>
        <div>
          <label className="label">New password *</label>
          <div className="relative">
            <input
              type={show ? 'text' : 'password'}
              className={`input pr-10 ${error ? 'input-error' : ''}`}
              value={password}
              autoFocus
              autoComplete="new-password"
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
            />
            <button
              type="button"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-bodydark2"
              aria-label={show ? 'Hide password' : 'Show password'}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <div>
          <label className="label">Confirm password *</label>
          <input
            type={show ? 'text' : 'password'}
            className={`input ${error ? 'input-error' : ''}`}
            value={confirm}
            autoComplete="new-password"
            onChange={(e) => {
              setConfirm(e.target.value);
              setError('');
            }}
          />
          {error && <p className="field-error">{error}</p>}
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
};

export default PasswordDialog;
