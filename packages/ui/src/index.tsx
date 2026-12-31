import type { LucideIcon } from 'lucide-react';
import './styles.css';

export { ActionMenu, IconButton, Loading, MenuSearch, Modal, SelectMenu, Spinner, ToggleMenu, TooltipProvider } from './controls';
export { Pane } from './pane';
export { HelpTip } from './help-tip';
export * as DropdownMenu from '@radix-ui/react-dropdown-menu';
export * as Tooltip from '@radix-ui/react-tooltip';
export { ResizeHandle } from './resize-handle';

interface Option<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

interface ChoiceProps<T extends string> {
  label: string;
  choices: Option<T>[];
  value: T;
  disabled: boolean;
  onChange: (value: T) => void;
}

export function Choice<T extends string>({ label, choices, value, disabled, onChange }: ChoiceProps<T>) {
  return (
    <div role="group" aria-label={label} className="choice inline-flex items-stretch gap-1 rounded-lg p-1">
      {choices.map(({ value: key, label: text, icon: Icon }) => (
        <button key={key} type="button" aria-pressed={key === value} disabled={disabled}
          onClick={() => { if (key !== value) onChange(key); }}
          className="inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium">
          {Icon && <Icon size={15} aria-hidden />}
          {text}
        </button>
      ))}
    </div>
  );
}
