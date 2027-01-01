import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ArrowLeftIcon,
  BeakerIcon,
  BuildingStorefrontIcon,
  ClipboardDocumentListIcon,
  DocumentTextIcon,
  HomeIcon,
  ShoppingCartIcon,
  TagIcon,
  ChartBarIcon,
  ClockIcon,
  ReceiptPercentIcon,
  TruckIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import useStore from '../../store/store';
import Logo from '../Logo';

interface SidebarProps {
  sidebarOpen: boolean;
  setSidebarOpen: (arg: boolean) => void;
  collapsed?: boolean; // hidden on large screens (header button or Ctrl+B)
}

type NavItem = {
  to: string;
  label: string;
  icon: typeof HomeIcon;
  end?: boolean;
};

type NavGroup = { heading: string; items: NavItem[] };

// Admin and pharmacist.
const STAFF_NAV: NavGroup[] = [
  {
    heading: 'Overview',
    items: [{ to: '/', label: 'Dashboard', icon: HomeIcon, end: true }],
  },
  {
    heading: 'Pharmacy',
    items: [
      { to: '/sales/new', label: 'POS', icon: ShoppingCartIcon },
      { to: '/sales', label: 'Sales & Invoices', icon: DocumentTextIcon, end: true },
      { to: '/medicine-sales', label: 'Medicine Sales', icon: ChartBarIcon },
      { to: '/shifts', label: 'Shift Closings', icon: ClockIcon },
    ],
  },
  {
    heading: 'Records',
    items: [
      { to: '/medicines', label: 'Medicine Inventory', icon: BeakerIcon },
      { to: '/purchase-requests', label: 'Purchase Requests', icon: TruckIcon },
      { to: '/vendors', label: 'Vendors', icon: BuildingStorefrontIcon },
      { to: '/vendor-medicines', label: 'Vendor Medicines', icon: TagIcon },
    ],
  },
];

// Pharmacists work at the counter: no dashboard, sales reports or purchase
// requests. They do see their own sales (Sales & Invoices as "My Sales").
const ADMIN_ONLY_PATHS = ['/', '/medicine-sales', '/purchase-requests', '/vendors', '/vendor-medicines'];

// The admin does not sell at the counter, so POS is left out of the admin's
// menu (the page is still reachable, e.g. from "New sale" on Sales & Invoices).
const PHARMACIST_ONLY_PATHS = ['/sales/new'];

const ADMIN_ONLY_NAV: NavGroup[] = [
  {
    heading: 'Administration',
    items: [
      { to: '/users', label: 'User Management', icon: UserGroupIcon },
      { to: '/settings/bill', label: 'Bill Settings', icon: ReceiptPercentIcon },
    ],
  },
];

const DOCTOR_NAV: NavGroup[] = [
  {
    heading: 'Doctor Portal',
    items: [
      { to: '/catalogue', label: 'Medicine Catalogue', icon: BeakerIcon },
      { to: '/orders', label: 'My Orders', icon: ClipboardDocumentListIcon },
      { to: '/purchase-requests', label: 'Purchase Requests', icon: TruckIcon },
    ],
  },
];

const VENDOR_NAV: NavGroup[] = [
  {
    heading: 'Vendor',
    items: [{ to: '/vendor-orders', label: 'Orders', icon: TruckIcon }],
  },
];

const Sidebar = ({ sidebarOpen, setSidebarOpen, collapsed = false }: SidebarProps) => {
  const { pathname } = useLocation();
  const role = useStore((state) => state.userDetails?.role);
  const sidebar = useRef<HTMLElement>(null);
  const nav =
    role === 'doctor'
      ? DOCTOR_NAV
      : role === 'vendor'
        ? VENDOR_NAV
        : role === 'admin'
        ? [
            ...STAFF_NAV.map((g) => ({ ...g, items: g.items.filter((i) => !PHARMACIST_ONLY_PATHS.includes(i.to)) })),
            ...ADMIN_ONLY_NAV,
          ]
        : STAFF_NAV.map((g) => ({
            ...g,
            items: g.items
              .filter((i) => !ADMIN_ONLY_PATHS.includes(i.to))
              .map((i) => (i.to === '/sales' ? { ...i, label: 'My Sales' } : i)),
          })).filter(
            (g) => g.items.length > 0,
          );

  // Close the mobile drawer after navigating.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // close if the esc key is pressed
  useEffect(() => {
    const keyHandler = ({ key }: KeyboardEvent) => {
      if (sidebarOpen && key === 'Escape') setSidebarOpen(false);
    };
    document.addEventListener('keydown', keyHandler);
    return () => document.removeEventListener('keydown', keyHandler);
  });

  return (
    <>
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-999 bg-black/30 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        ref={sidebar}
        className={`no-print absolute left-0 top-0 z-9999 flex h-full w-64 shrink-0 flex-col overflow-y-hidden border-r border-stroke bg-white duration-300 ease-linear dark:border-strokedark dark:bg-boxdark lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:hidden' : ''}`}
      >
        <div className="flex h-16 items-center justify-between gap-2 border-b border-stroke px-5 dark:border-strokedark">
          <NavLink to="/">
            <Logo />
          </NavLink>
          <button
            onClick={() => setSidebarOpen(false)}
            aria-label="Close menu"
            className="block lg:hidden"
          >
            <ArrowLeftIcon className="h-5 w-5" />
          </button>
        </div>

        <nav className="no-scrollbar flex-1 overflow-y-auto px-3 py-5">
          {nav.map((group) => (
            <div key={group.heading} className="mb-6">
              <h3 className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-bodydark2">
                {group.heading}
              </h3>
              <ul className="flex flex-col gap-1">
                {group.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end}
                      className={({ isActive }) =>
                        `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                          isActive
                            ? 'bg-primary-light text-primary-dark'
                            : 'text-body hover:bg-gray-2 hover:text-black dark:text-bodydark1 dark:hover:bg-meta-4'
                        }`
                      }
                    >
                      <item.icon className="h-5 w-5 shrink-0" />
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
    </>
  );
};

export default Sidebar;
