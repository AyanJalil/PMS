import { InboxIcon } from '@heroicons/react/24/outline';

const EmptyState = ({ text = 'Nothing here yet' }: { text?: string }) => (
  <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-bodydark2">
    <InboxIcon className="h-10 w-10" />
    <p className="text-sm">{text}</p>
  </div>
);

export default EmptyState;
