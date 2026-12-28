import { Link } from 'react-router-dom';
import { Bars3Icon } from '@heroicons/react/24/outline';
import DropdownUser from './DropdownUser';
import Logo from '../Logo';
import { USE_MOCK } from '../../services/config';

const Header = (props: {
  sidebarOpen: boolean;
  setSidebarOpen: (arg0: boolean) => void;
}) => {
  return (
    <header className="no-print sticky top-0 z-999 flex w-full border-b border-stroke bg-white dark:border-strokedark dark:bg-boxdark">
      <div className="flex h-16 flex-grow items-center justify-between px-4 md:px-8">
        <div className="flex items-center gap-3 lg:hidden">
          <button
            aria-controls="sidebar"
            aria-label="Open menu"
            onClick={(e) => {
              e.stopPropagation();
              props.setSidebarOpen(!props.sidebarOpen);
            }}
            className="rounded-md border border-stroke bg-white p-1.5 shadow-sm dark:border-strokedark dark:bg-boxdark"
          >
            <Bars3Icon className="h-5 w-5" />
          </button>
          <Link to="/">
            <Logo compact />
          </Link>
        </div>

        <div className="hidden lg:block">
          {USE_MOCK && (
            <span className="rounded-full bg-warning/15 px-3 py-1 text-xs font-medium text-[#B45309]">
              Demo mode: data is saved in this browser only
            </span>
          )}
        </div>

        <DropdownUser />
      </div>
    </header>
  );
};

export default Header;
