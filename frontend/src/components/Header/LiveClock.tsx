import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { ClockIcon } from '@heroicons/react/24/outline';

// Today's date and the time, ticking every second.
const LiveClock = () => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="flex items-center gap-2 text-sm" aria-live="off">
      <ClockIcon className="h-5 w-5 text-primary" />
      <span className="tabular-nums font-semibold text-black dark:text-white">{format(now, 'hh:mm:ss a')}</span>
      <span className="hidden text-body md:inline">{format(now, 'EEE, dd MMM yyyy')}</span>
    </div>
  );
};

export default LiveClock;
