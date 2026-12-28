const Logo = ({ compact = false }: { compact?: boolean }) => (
  <span className="flex items-center gap-2.5">
    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
      <svg viewBox="0 0 64 64" className="h-5 w-5" aria-hidden="true">
        <path d="M27 10h10v17h17v10H37v17H27V37H10V27h17z" fill="#fff" />
      </svg>
    </span>
    {!compact && (
      <span className="leading-tight">
        <span className="block text-base font-bold text-black dark:text-white">
          Pharmacy
        </span>
        <span className="block text-xs text-body">Management System</span>
      </span>
    )}
  </span>
);

export default Logo;
