import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Bars3Icon } from '@heroicons/react/24/outline';
import DropdownUser from './DropdownUser';
import LiveClock from './LiveClock';
import Logo from '../Logo';
import useStore from '../../store/store';
import { getMe } from '../../services/auth';
import { getDrawer } from '../../services/drawer';
import { getReceiptSettings } from '../../services/settings';
import { USE_MOCK } from '../../services/config';
import { SHIFT, counterOf } from '../../constants';
import { daysBetween, formatDate, formatMoney } from '../../utils/common';

// How often the signed-in user's details and the open shift are re-read.
const REFRESH_MS = 60_000;

const Header = (props: {
  sidebarOpen: boolean;
  setSidebarOpen: (arg0: boolean) => void;
  collapsed?: boolean;
  toggleCollapsed?: () => void;
}) => {
  const user = useStore((s) => s.userDetails);
  const setUserDetails = useStore((s) => s.setUserDetails);
  const shift = useStore((s) => s.shift);
  const setShift = useStore((s) => s.setShift);
  const setReceipt = useStore((s) => s.setReceipt);
  const isStaff = user?.role === 'admin' || user?.role === 'pharmacist';
  // The shift badge is the pharmacist's; the admin does not work shifts.
  const showShift = user?.role === 'pharmacist';

  useEffect(() => {
    const refresh = () => {
      getMe().then((res) => {
        if (res.success) setUserDetails(res.data);
      });
      if (isStaff) {
        getDrawer().then((res) => res.success && setShift(res.data));
        getReceiptSettings().then((res) => res.success && setReceipt(res.data));
      }
    };
    refresh();
    const t = setInterval(refresh, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', refresh);
    };
  }, [setUserDetails, setShift, setReceipt, isStaff]);

  return (
    <header className="no-print sticky top-0 z-999 flex w-full shrink-0 border-b border-stroke bg-white dark:border-strokedark dark:bg-boxdark">
      <div className="flex h-16 flex-grow items-center justify-between px-4 md:px-8">
        <div className="flex items-center gap-3">
          {/* Large screens: hide or show the sidebar (also Ctrl+B) */}
          <button
            aria-controls="sidebar"
            aria-label={props.collapsed ? "Show sidebar" : "Hide sidebar"}
            title={`${props.collapsed ? "Show" : "Hide"} sidebar (Ctrl+B)`}
            onClick={props.toggleCollapsed}
            className="hidden rounded-md border border-stroke bg-white p-1.5 shadow-sm hover:bg-gray-2 dark:border-strokedark dark:bg-boxdark lg:inline-flex"
          >
            <Bars3Icon className="h-5 w-5" />
          </button>
          <button
            aria-controls="sidebar"
            aria-label="Open menu"
            onClick={(e) => {
              e.stopPropagation();
              props.setSidebarOpen(!props.sidebarOpen);
            }}
            className="rounded-md border border-stroke bg-white p-1.5 shadow-sm dark:border-strokedark dark:bg-boxdark lg:hidden"
          >
            <Bars3Icon className="h-5 w-5" />
          </button>
          <Link to="/" className={props.collapsed ? "" : "lg:hidden"}>
            <Logo compact />
          </Link>
          <div className="ml-2 flex items-center gap-4">
          <LiveClock />
          {showShift && shift && (
            <span
              className={`badge hidden sm:inline-flex ${SHIFT[shift.shift].className} ${daysBetween(shift.openedAt) > 0 ? 'ring-1 ring-warning' : ''}`}
              title={`Started ${formatDate(shift.openedAt, 'dd MMM yyyy, hh:mm a')}`}
            >
              {SHIFT[shift.shift].label} ·{' '}
              {daysBetween(shift.openedAt) > 0
                ? `since ${formatDate(shift.openedAt, 'dd MMM')}`
                : formatDate(shift.openedAt, 'dd MMM')}{' '}
              · {shift.openedBy.name} ·{' '}
              {counterOf(shift) === 'bill'
                ? `Bill counter · ${shift.summary.billsCount ?? 0} bills`
                : `Cash counter · Drawer ${formatMoney(shift.summary.expectedCash)}`}
            </span>
          )}
          {showShift && shift === null && (
            <span className="badge hidden bg-gray-2 text-body sm:inline-flex">No shift open</span>
          )}
          {USE_MOCK && (
            <span className="hidden rounded-full bg-warning/15 px-3 py-1 text-xs font-medium text-[#B45309] xl:inline">
              Demo mode: data is saved in this browser only
            </span>
          )}
          </div>
        </div>

        <DropdownUser />
      </div>
    </header>
  );
};

export default Header;
