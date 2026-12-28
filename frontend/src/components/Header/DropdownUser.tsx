import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowPathIcon,
  ArrowRightOnRectangleIcon,
  ChevronDownIcon,
} from '@heroicons/react/24/outline';
import ClickOutside from '../ClickOutside';
import useStore from '../../store/store';
import { userLogout } from '../../services/auth';
import { USE_MOCK } from '../../services/config';
import { ROLE } from '../../constants';
import { resetDB } from '../../services/mock/db';

const DropdownUser = () => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const logout = useStore((state) => state.logout);
  const user = useStore((state) => state.userDetails);
  const navigate = useNavigate();

  const handleLogout = async () => {
    await userLogout();
    logout();
    setTimeout(() => navigate('/signin'), 0);
  };

  const handleResetDemo = () => {
    if (!window.confirm('Reset all demo data to the original sample records?')) return;
    resetDB();
    window.location.reload();
  };

  const initials = (user?.name ?? '?')
    .replace(/^Dr\.?\s*/i, '')
    .split(' ')
    .map((s) => s[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <ClickOutside onClick={() => setDropdownOpen(false)} className="relative">
      <button
        onClick={() => setDropdownOpen(!dropdownOpen)}
        className="flex items-center gap-3"
      >
        <span className="hidden text-right sm:block">
          <span className="block text-sm font-medium text-black dark:text-white">
            {user?.name}
          </span>
          <span className="block text-xs text-body">
            {user?.role ? ROLE[user.role].label : ''}
          </span>
        </span>
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-light text-sm font-semibold text-primary-dark">
          {initials}
        </span>
        <ChevronDownIcon className="hidden h-4 w-4 sm:block" />
      </button>

      {dropdownOpen && (
        <div className="absolute right-0 mt-3 flex w-60 flex-col rounded-lg border border-stroke bg-white py-2 shadow-default dark:border-strokedark dark:bg-boxdark">
          <div className="border-b border-stroke px-4 pb-2 text-xs text-body dark:border-strokedark">
            {user?.email}
          </div>
          {USE_MOCK && (
            <button
              onClick={handleResetDemo}
              className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-gray-2 dark:hover:bg-meta-4"
            >
              <ArrowPathIcon className="h-5 w-5" />
              Reset demo data
            </button>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center gap-3 px-4 py-2.5 text-sm text-danger hover:bg-gray-2 dark:hover:bg-meta-4"
          >
            <ArrowRightOnRectangleIcon className="h-5 w-5" />
            Log Out
          </button>
        </div>
      )}
    </ClickOutside>
  );
};

export default DropdownUser;
