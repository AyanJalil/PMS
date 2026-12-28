import {
  Dialog,
  DialogBackdrop,
  DialogPanel,
  DialogTitle,
} from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { ReactNode } from 'react';

interface ModalProps {
  isOpen: boolean;
  close: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const Modal = ({
  isOpen,
  close,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
}: ModalProps) => (
  <Dialog open={isOpen} onClose={close} className="no-print relative z-99999">
    <DialogBackdrop className="fixed inset-0 bg-black/40" />
    <div className="fixed inset-0 overflow-y-auto">
      <div className="flex min-h-full items-center justify-center p-4">
        <DialogPanel
          className={`w-full ${SIZES[size]} rounded-xl bg-white shadow-xl dark:bg-boxdark`}
        >
          <div className="flex items-start justify-between gap-4 border-b border-stroke px-6 py-4 dark:border-strokedark">
            <div>
              <DialogTitle className="text-lg font-semibold text-black dark:text-white">
                {title}
              </DialogTitle>
              {subtitle && <p className="mt-0.5 text-sm text-body">{subtitle}</p>}
            </div>
            <button onClick={close} aria-label="Close" className="text-body hover:text-black">
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>
          <div className="px-6 py-5">{children}</div>
          {footer && (
            <div className="flex justify-end gap-3 border-t border-stroke px-6 py-4 dark:border-strokedark">
              {footer}
            </div>
          )}
        </DialogPanel>
      </div>
    </div>
  </Dialog>
);

export default Modal;
