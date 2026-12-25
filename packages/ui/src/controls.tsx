import type { ComponentProps, ReactElement, ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Menu from '@radix-ui/react-dropdown-menu';
import * as Tooltip from '@radix-ui/react-tooltip';
import { Check, X } from 'lucide-react';

export const TooltipProvider = Tooltip.Provider;

export function IconButton({ label, hint, children, ...props }: ComponentProps<'button'> & {
  label: string;
  hint?: string;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button type="button" className="icon-button" aria-label={label} {...props}>{children}</button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content sideOffset={6} className="tip" collisionPadding={8}>
          {label}{hint && <kbd>{hint}</kbd>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Modal({ trigger, title, description, closeLabel, children }: {
  trigger: ReactElement;
  title: string;
  description: string;
  closeLabel: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog panel custom-scrollbar">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label={closeLabel}><X size={17} aria-hidden /></IconButton>
            </Dialog.Close>
          </div>
          <Dialog.Description className="muted mb-5 mt-1 text-sm">{description}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ToggleMenu({ trigger, items, action, disabled }: {
  trigger: ReactElement;
  items: { label: string; checked: boolean; hint: string; toggle: () => void }[];
  action: { label: string; run: () => void };
  disabled: boolean;
}) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>{trigger}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="popup panel" align="end" sideOffset={7} collisionPadding={8}>
          {items.map(item => (
            <Menu.CheckboxItem key={item.label} className="menu-item" disabled={disabled}
              checked={item.checked} onCheckedChange={item.toggle} onSelect={event => event.preventDefault()}>
              <span className="w-4"><Menu.ItemIndicator><Check size={14} aria-hidden /></Menu.ItemIndicator></span>
              {item.label}<kbd>{item.hint}</kbd>
            </Menu.CheckboxItem>
          ))}
          <Menu.Separator className="my-1 border-t" />
          <Menu.Item className="menu-item" disabled={disabled} onSelect={action.run}>{action.label}</Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
