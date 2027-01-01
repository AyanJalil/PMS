import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import type { TableColumn } from 'react-data-table-component';
import {
  KeyIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  UserPlusIcon,
} from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import GlobalTable from '../../components/Tables/GlobalTable';
import useDebounce from '../../hooks/useDebounce';
import useStore from '../../store/store';
import { ROLE } from '../../constants';
import { getUsers } from '../../services/users';
import { formatDate, formatDateTime } from '../../utils/common';
import type { ManagedUser, UserRole } from '../../types';
import UserDialog from './UserDialog';
import PasswordDialog from './PasswordDialog';

const ROLE_TABS: { value: UserRole | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'doctor', label: 'Doctors' },
  { value: 'pharmacist', label: 'Pharmacists' },
  { value: 'admin', label: 'Admins' },
  { value: 'vendor', label: 'Vendors' },
];

const Users = () => {
  const myId = useStore((s) => s.userDetails?.id);
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 250);
  const [role, setRole] = useState<UserRole | ''>('');
  const [rows, setRows] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<{ open: boolean; user: ManagedUser | null }>({ open: false, user: null });
  const [passwordFor, setPasswordFor] = useState<ManagedUser | null>(null);

  const load = async () => {
    setLoading(true);
    const res = await getUsers({ search: debounced, role });
    setLoading(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    setRows(res.data);
  };

  useEffect(() => {
    load();
  }, [debounced, role]);

  const counts = useMemo(() => {
    const active = rows.filter((u) => u.isActive).length;
    return { active, disabled: rows.length - active };
  }, [rows]);

  const columns: TableColumn<ManagedUser>[] = [
    {
      name: 'Name',
      grow: 2,
      sortable: true,
      selector: (u) => u.name,
      cell: (u) => (
        <div className="py-2">
          <span className="block font-medium text-black dark:text-white">
            {u.name}
            {u.id === myId && <span className="ml-2 text-xs font-normal text-body">(you)</span>}
          </span>
          <span className="block text-xs text-body">{u.email}</span>
        </div>
      ),
    },
    {
      name: 'Role',
      sortable: true,
      selector: (u) => u.role,
      cell: (u) => <span className={`badge ${ROLE[u.role].className}`}>{ROLE[u.role].label}</span>,
    },
    {
      name: 'Status',
      sortable: true,
      selector: (u) => (u.isActive ? 1 : 0),
      cell: (u) =>
        u.isActive ? (
          <span className="badge bg-success/15 text-success">Active</span>
        ) : (
          <span className="badge bg-danger/15 text-danger">Disabled</span>
        ),
    },
    {
      name: 'Last sign-in',
      sortable: true,
      selector: (u) => u.lastLoginAt ?? '',
      format: (u) => (u.lastLoginAt ? formatDateTime(u.lastLoginAt) : 'Never'),
    },
    {
      name: 'Added',
      sortable: true,
      selector: (u) => u.createdAt,
      cell: (u) => (
        <div>
          <span className="block">{formatDate(u.createdAt)}</span>
          {u.createdBy && <span className="block text-xs text-body">by {u.createdBy}</span>}
        </div>
      ),
    },
    {
      name: '',
      right: true,
      cell: (u) => (
        <div className="flex gap-2">
          <button
            className="btn-outline btn-sm"
            aria-label={`Change password for ${u.name}`}
            title="Set new password"
            onClick={() => setPasswordFor(u)}
          >
            <KeyIcon className="h-4 w-4" />
          </button>
          <button
            className="btn-outline btn-sm"
            aria-label={`Edit ${u.name}`}
            title="Edit"
            onClick={() => setDialog({ open: true, user: u })}
          >
            <PencilSquareIcon className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <Breadcrumb
        pageName="User Management"
        subtitle="Add doctors and pharmacists, change their access or reset passwords"
        actions={
          <button className="btn-primary" onClick={() => setDialog({ open: true, user: null })}>
            <UserPlusIcon className="h-4 w-4" /> Add user
          </button>
        }
      />
      <div className="card">
        <div className="card-header flex-wrap">
          <div className="flex flex-wrap gap-2">
            {ROLE_TABS.map((t) => (
              <button
                key={t.value}
                className={role === t.value ? 'btn-primary btn-sm' : 'btn-outline btn-sm'}
                onClick={() => setRole(t.value)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="relative w-full md:w-80">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-bodydark2" />
            <input
              className="input pl-9"
              placeholder="Search by name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <p className="px-5 pt-3 text-sm text-body">
          {rows.length} user(s) · {counts.active} active
          {counts.disabled > 0 && ` · ${counts.disabled} disabled`}
          {role === 'vendor' && (
            <>
              {' · '}New vendors are added on the{' '}
              <Link to="/vendors" className="font-medium text-primary hover:underline">
                Vendors
              </Link>{' '}
              page.
            </>
          )}
        </p>
        <div className="p-2">
          <GlobalTable
            columns={columns}
            data={rows}
            loading={loading && rows.length === 0}
            onRowClicked={(u) => setDialog({ open: true, user: u })}
            emptyText="No users found"
          />
        </div>
      </div>

      <UserDialog
        isOpen={dialog.open}
        user={dialog.user}
        isSelf={!!dialog.user && dialog.user.id === myId}
        close={() => setDialog({ open: false, user: null })}
        onSaved={() => {
          setDialog({ open: false, user: null });
          load();
        }}
      />
      <PasswordDialog user={passwordFor} isSelf={passwordFor?.id === myId} close={() => setPasswordFor(null)} />
    </>
  );
};

export default Users;
