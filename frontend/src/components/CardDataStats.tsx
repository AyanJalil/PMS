import { ReactNode } from 'react';

interface CardDataStatsProps {
  title: string;
  total: ReactNode;
  hint?: ReactNode;
  icon: ReactNode;
  tone?: 'primary' | 'warning' | 'danger' | 'info';
  compact?: boolean; // smaller, for pages that fit the screen
}

const TONES = {
  primary: 'bg-primary-light text-primary-dark',
  warning: 'bg-warning/15 text-[#B45309]',
  danger: 'bg-danger/10 text-danger',
  info: 'bg-meta-5/10 text-meta-5',
};

const CardDataStats = ({ title, total, hint, icon, tone = 'primary', compact }: CardDataStatsProps) => (
  <div className={`card ${compact ? 'px-4 py-3' : 'p-5'}`}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-body`}>{title}</p>
        <h4 className={`${compact ? 'mt-1 text-xl' : 'mt-2 text-title-md'} font-bold text-black dark:text-white`}>{total}</h4>
        {hint && <p className={`${compact ? 'mt-0.5 truncate' : 'mt-1'} text-xs text-bodydark2`}>{hint}</p>}
      </div>
      <span className={`flex shrink-0 items-center justify-center rounded-full ${compact ? 'h-9 w-9 [&>svg]:h-5 [&>svg]:w-5' : 'h-11 w-11'} ${TONES[tone]}`}>
        {icon}
      </span>
    </div>
  </div>
);

export default CardDataStats;
