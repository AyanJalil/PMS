import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { useEffect, useState } from 'react';
import Modal from '../Dialog/Modal';

interface ConfirmationModalProps {
  isOpen: boolean;
  close: () => void;
  onConfirm: (reason: string) => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  // Shows a text box (e.g. a cancellation reason) passed to onConfirm.
  reasonLabel?: string;
}

const ConfirmationModal = ({
  isOpen,
  close,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  reasonLabel,
}: ConfirmationModalProps) => {
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (!isOpen) setReason('');
  }, [isOpen]);

  return (
    <Modal
      isOpen={isOpen}
      close={close}
      title={title}
      size="sm"
      footer={
        <>
          <button className="btn-outline" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button
            className={danger ? 'btn-danger' : 'btn-primary'}
            onClick={() => onConfirm(reason)}
            disabled={busy}
          >
            {busy ? 'Please wait…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
            danger ? 'bg-danger/10 text-danger' : 'bg-primary-light text-primary'
          }`}
        >
          <ExclamationTriangleIcon className="h-5 w-5" />
        </span>
        <p className="text-sm text-body">{message}</p>
      </div>
      {reasonLabel && (
        <div className="mt-4">
          <label className="label">{reasonLabel}</label>
          <textarea
            className="input"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
    </Modal>
  );
};

export default ConfirmationModal;
