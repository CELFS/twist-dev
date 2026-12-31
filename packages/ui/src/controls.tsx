import { useEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Check, ChevronDown, LoaderCircle, X } from 'lucide-react';

export const TooltipProvider = Tooltip.Provider;

export function Spinner({ size = 16 }: { size?: number }) {
  return <LoaderCircle size={size} className="spinner" aria-hidden />;
}

export function Loading({ label, compact }: { label: string; compact?: boolean }) {
  return <div role="status" aria-label={label} className={compact ? 'loading compact' : 'loading'}>
    <Spinner size={compact ? 14 : 18} />
  </div>;
}

export function IconButton({ label, hint, children, loading, tipClassName, ...props }: ComponentProps<'button'> & {
  label: string;
  hint?: string;
  tipClassName?: string;
  loading?: boolean;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" className="icon-button" aria-label={label} {...props}
          disabled={loading || props.disabled} aria-busy={loading || props['aria-busy']}>
          {loading ? <Spinner size={15} /> : children}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="bottom" sideOffset={6} className={tipClassName ? 'tip ' + tipClassName : 'tip'} collisionPadding={8}>
          {label}{hint && <kbd>{hint}</kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Modal({ trigger, title, description, closeLabel, closeDisabled, children, onDismiss, onOverlayClick }: {
  trigger?: ReactElement;
  closeDisabled?: boolean;
  onDismiss?: () => void;
  onOverlayClick?: () => void;
  title: string;
  description: ReactNode;
  closeLabel: string;
  children: ReactNode;
}) {
  // Controlled dialogs mount without a Dialog.Trigger. Capture focus before children can autoFocus.
  const [opener] = useState(() => trigger ? null : globalThis.document?.activeElement);
  return (
    <Dialog.Root open={onDismiss ? true : undefined} onOpenChange={open => { if (!open && !closeDisabled) onDismiss?.(); }}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" onClick={onOverlayClick && (event => {
          if (event.target === event.currentTarget && event.button === 0 && !event.ctrlKey) onOverlayClick();
        })} />
        <Dialog.Content className="dialog panel custom-scrollbar"
          onCloseAutoFocus={() => {
            if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected)
              opener.focus({ preventScroll: true });
          }}
          onPointerDownOutside={event => {
            if (onOverlayClick || event.detail.originalEvent.button !== 0) event.preventDefault();
          }}>
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
            <Dialog.Close type="button" disabled={closeDisabled} className="icon-button shrink-0" aria-label={closeLabel}>
              <X size={17} aria-hidden />
            </Dialog.Close>
          </div>
          <Dialog.Description className="muted mb-3 mt-1 text-sm">{description}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface MenuSearchLabels { label: string; empty: string }

export function MenuSearch<T>({ search, items, text, children }: {
  search?: MenuSearchLabels; items: T[]; text: (item: T) => string;
  children: (items: T[], filtering: boolean) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Let the menu finish moving focus into its portal before focusing the field.
    if (input.current) queueMicrotask(() => input.current?.focus({ preventScroll: true }));
  }, []);
  if (!search) return children(items, false);
  const needle = query.trim().toLowerCase();
  const matches = needle ? items.filter(item => text(item).toLowerCase().includes(needle)) : items;
  // Radix normally moves focus to each item under the pointer, even as the list filters.
  function keepTyping(event: React.PointerEvent) {
    if (document.activeElement === input.current) event.stopPropagation();
  }
  return <>
    <input ref={input} type="search" className="menu-search" value={query}
      aria-label={search.label} placeholder={search.label} onChange={event => {
        setQuery(event.target.value);
        if (results.current) results.current.scrollTop = 0;
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' || event.key === 'Tab') return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const choices = results.current!.querySelectorAll<HTMLElement>('.menu-item:not([data-disabled])');
        choices[event.key === 'ArrowDown' ? 0 : choices.length - 1]?.focus();
      }} />
    <div ref={results} className="menu-results custom-scrollbar"
      onPointerMoveCapture={keepTyping} onPointerOutCapture={keepTyping}>
      {matches.length ? children(matches, !!needle) : <p role="status" className="muted">{search.empty}</p>}
    </div>
  </>;
}

export function SelectMenu({ label, options, value, onChange, disabled, trigger, onOpenChange, message, search }: {
  label: string;
  options: { value: string; label: string; searchText?: string; disabled?: boolean; leading?: ReactNode; trailing?: ReactNode }[];
  search?: MenuSearchLabels;
  trigger?: ReactElement;
  onOpenChange?: (open: boolean) => void;
  message?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const align = options.some(option => option.trailing);
  return (
    <Menu.Root onOpenChange={onOpenChange}>
      {trigger ? <Menu.Trigger asChild disabled={disabled}>{trigger}</Menu.Trigger> :
      <Menu.Trigger className="select-menu" disabled={disabled} aria-label={label}>
        {options.find(o => o.value === value)?.leading}
        <span className="truncate">{options.find(o => o.value === value)?.label ?? value}</span>
        <ChevronDown size={14} className="shrink-0" aria-hidden />
      </Menu.Trigger>}
      <Menu.Portal>
        <Menu.Content className="popup panel custom-scrollbar" align="start" sideOffset={5} collisionPadding={8}>
          {message}
          <MenuSearch search={search} items={options} text={option => option.searchText ?? option.label}>
            {items => <Menu.RadioGroup value={value} onValueChange={onChange}>
              {items.map(option => (
                <Menu.RadioItem key={option.value} value={option.value} className="menu-item" disabled={option.disabled}
                  textValue={option.label} title={option.label}>
                  {option.leading}
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {option.trailing}
                  <Menu.ItemIndicator forceMount={align || undefined} className="shrink-0 data-[state=unchecked]:invisible">
                    <Check size={14} aria-hidden />
                  </Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>}
          </MenuSearch>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function ActionMenu({ trigger, items, context }: {
  trigger: ReactElement;
  items: { label: string; icon: ReactNode; run: () => void; immediate?: boolean; disabled?: boolean; hint?: string }[];
  context?: { dismiss: () => void; target: HTMLElement };
}) {
  const pending = useRef<(() => void) | undefined>(undefined);
  const validTarget = () => !context || (context.target.isConnected && !context.target.matches(':disabled'));
  return <Menu.Root defaultOpen={!!context}>
    <Menu.Trigger asChild>{trigger}</Menu.Trigger>
    <Menu.Portal>
      <Menu.Content className="popup panel custom-scrollbar" align={context ? 'start' : 'end'} sideOffset={4} collisionPadding={8}
        onCloseAutoFocus={event => {
          if (context) {
            event.preventDefault();
            context.dismiss();
            if (!validTarget()) return;
            context.target.focus({ preventScroll: true });
          }
          const run = pending.current;
          pending.current = undefined;
          run?.();
        }}>
        {items.map(item => <Menu.Item key={item.label} className="menu-item" disabled={item.disabled}
          onSelect={() => {
            // Clipboard writes need the selection gesture, before focus is restored.
            if (!item.immediate) pending.current = item.run;
            else if (validTarget()) item.run();
          }}>{item.icon}
          {context ? <span className="min-w-0 truncate" title={item.label}>{item.label}</span> : item.label}
          {item.hint && <kbd>{item.hint}</kbd>}
        </Menu.Item>)}
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}

export function ToggleMenu({ trigger, items, action, extraAction, disabled }: {
  trigger: ReactElement;
  items: { id?: number; label: string; checked: boolean; hint: string; toggle: () => void }[];
  action: { label: string; run: () => void };
  extraAction?: { label: string; run: () => void };
  disabled: boolean;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild disabled={disabled}>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="popup panel custom-scrollbar" align="end" sideOffset={7} collisionPadding={8}>
          {items.map(item => (
            <Menu.CheckboxItem key={item.id ?? item.label} className="menu-item" disabled={disabled}
              checked={item.checked} onCheckedChange={item.toggle} onSelect={event => event.preventDefault()}>
              <span className="w-4 shrink-0"><Menu.ItemIndicator><Check size={14} aria-hidden /></Menu.ItemIndicator></span>
              <span className="truncate" title={item.label}>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}
            </Menu.CheckboxItem>
          ))}
          <Menu.Separator className="my-1 border-t" />
          {extraAction && <Menu.Item className="menu-item" disabled={disabled} onSelect={extraAction.run}>{extraAction.label}</Menu.Item>}
          <Menu.Item className="menu-item" disabled={disabled} onSelect={action.run}>{action.label}</Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
