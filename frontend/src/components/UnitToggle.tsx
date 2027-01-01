// Box / Unit switch for a quantity, shown when a medicine has a box size.
export type QtyUnit = 'unit' | 'box';

interface UnitToggleProps {
  value: QtyUnit;
  onChange: (u: QtyUnit) => void;
  packSize: number;
  label?: string; // for screen readers: whose quantity it is
  disabled?: boolean;
  size?: 'sm' | 'md';
}

const UnitToggle = ({ value, onChange, packSize, label, disabled, size = 'md' }: UnitToggleProps) => {
  const pad = size === 'sm' ? 'px-2 text-[11px] leading-[18px]' : 'px-2.5 py-1 text-xs';
  const opt = (u: QtyUnit, text: string, title: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === u}
      title={title}
      disabled={disabled}
      onClick={() => onChange(u)}
      className={`${pad} whitespace-nowrap font-medium transition ${
        value === u ? 'bg-primary text-white' : 'bg-white text-body hover:bg-gray-2 dark:bg-boxdark dark:hover:bg-meta-4'
      } disabled:opacity-60`}
    >
      {text}
    </button>
  );
  return (
    <div
      role="radiogroup"
      aria-label={label ? `Unit for ${label}` : 'Box or unit'}
      className="inline-flex shrink-0 overflow-hidden rounded-md border border-stroke dark:border-strokedark"
    >
      {opt('unit', 'Unit', 'Count single units')}
      {opt('box', `Box ×${packSize}`, `Count whole boxes of ${packSize}`)}
    </div>
  );
};

export default UnitToggle;
