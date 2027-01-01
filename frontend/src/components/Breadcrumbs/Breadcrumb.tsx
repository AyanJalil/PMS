import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeftIcon } from '@heroicons/react/24/outline';

interface BreadcrumbProps {
  pageName: string;
  subtitle?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  compact?: boolean; // less space below, for pages that fit the screen
}

// Page heading used at the top of every screen.
const Breadcrumb = ({ pageName, subtitle, back, actions, compact }: BreadcrumbProps) => (
  <div className={`no-print ${compact ? 'mb-3' : 'mb-6'}`}>
    {back && (
      <Link
        to={back.to}
        className="mb-2 inline-flex items-center gap-1 text-sm text-body hover:text-primary"
      >
        <ChevronLeftIcon className="h-4 w-4" />
        {back.label}
      </Link>
    )}
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="page-title">{pageName}</h2>
        {subtitle && <div className={`${compact ? 'mt-0.5 text-xs' : 'mt-1 text-sm'} text-body`}>{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </div>
  </div>
);

export default Breadcrumb;
