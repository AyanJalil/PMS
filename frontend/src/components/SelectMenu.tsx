import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react';
import { CheckIcon, ChevronUpDownIcon } from '@heroicons/react/20/solid';

// A dropdown in the app's own style (the browser's <select> list cannot be
// styled). Keyboard: Enter / Space opens, ↑ ↓ move, Enter picks, Esc closes.
interface SelectMenuProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  placeholder?: string;
  className?: string;
  'aria-label'?: string;
}

function SelectMenu<T extends string>({ value, onChange, options, placeholder = 'Select…', className = '', ...rest }: SelectMenuProps<T>) {
  const current = options.find((o) => o.value === value);
  return (
    <Listbox value={value} onChange={onChange}>
      <div className={`relative ${className}`}>
        <ListboxButton
          aria-label={rest['aria-label']}
          className="input flex items-center justify-between gap-2 text-left data-[open]:border-primary"
        >
          <span className={current && current.value !== '' ? 'text-black dark:text-white' : 'text-bodydark2'}>
            {current?.label ?? placeholder}
          </span>
          <ChevronUpDownIcon className="h-5 w-5 shrink-0 text-bodydark2" aria-hidden />
        </ListboxButton>
        <ListboxOptions
          anchor={{ to: 'bottom start', gap: 4 }}
          // Esc closes only the list, not a dialog around it.
          onKeyDown={(e) => e.key === 'Escape' && e.stopPropagation()}
          className="z-[100000] max-h-60 w-[var(--button-width)] overflow-y-auto rounded-md border border-stroke bg-white py-1 shadow-card focus:outline-none dark:border-strokedark dark:bg-boxdark"
        >
          {options.map((o) => (
            <ListboxOption
              key={o.value || '_empty'}
              value={o.value}
              className="group flex cursor-pointer items-center justify-between px-3 py-2 text-sm text-black data-[focus]:bg-primary/10 data-[selected]:font-medium data-[selected]:text-primary dark:text-white"
            >
              <span>{o.label}</span>
              <CheckIcon className="invisible h-4 w-4 text-primary group-data-[selected]:visible" aria-hidden />
            </ListboxOption>
          ))}
        </ListboxOptions>
      </div>
    </Listbox>
  );
}

export default SelectMenu;
