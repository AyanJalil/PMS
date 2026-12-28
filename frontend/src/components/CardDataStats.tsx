import { ReactNode } from 'react';

interface CardDataStatsProps {
  title: string;
  total: ReactNode;
  hint?: ReactNode;
  icon: ReactNode;
  tone?: 'primary' | 'warning' | 'danger' | 'info';
}

const TONES = {
  primary: 'bg-primary-light text-primary-dark',
  warning: 'bg-warning/15 text-[#B45309]',
  danger: 'bg-danger/10 text-danger',
  info: 'bg-meta-5/10 text-meta-5',
};

const CardDataStats = ({ title, total, hint, icon, tone = 'primary' }: CardDataStatsProps) => (
  <div className="card p-5">
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm font-medium text-body">{title}</p>
        <h4 className="mt-2 text-title-md font-bold text-black dark:text-white">{total}</h4>
        {hint && <p className="mt-1 text-xs text-bodydark2">{hint}</p>}
      </div>
      <span className={`flex h-11 w-11 items-center justify-center rounded-full ${TONES[tone]}`}>
        {icon}
      </span>
    </div>
  </div>
);

export default CardDataStats;
