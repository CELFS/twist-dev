import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import * as Tabs from '@radix-ui/react-tabs';
import { IconButton } from './controls';

interface PaneTab {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

export function Pane({ label, tabs, value, onChange, iconsOnly, tools }: {
  label: string; tabs: [PaneTab, ...PaneTab[]]; value?: string; onChange?: (id: string) => void;
  iconsOnly?: boolean;
  tools?: ReactNode;
}) {
  return (
    <Tabs.Root className="pane" defaultValue={tabs[0].id} value={value} onValueChange={onChange}>
      <div className="pane-header">
        <Tabs.List className="pane-tabs custom-scrollbar" aria-label={label}>
          {tabs.map(({ id, label, icon: Icon }) => iconsOnly ? (
            <Tabs.Trigger key={id} value={id} asChild>
              <IconButton label={label} className="pane-tab justify-center w-7"
                onMouseDownCapture={event => {
                  // Radix focuses the trigger during mousedown, before the browser's default focus action.
                  if (event.button === 0 && !event.ctrlKey) event.currentTarget.dataset.pointerFocus = '';
                }}
                onKeyDownCapture={event => { delete event.currentTarget.dataset.pointerFocus; }}
                onBlur={event => { delete event.currentTarget.dataset.pointerFocus; }}>
                <Icon size={16} aria-hidden />
              </IconButton>
            </Tabs.Trigger>
          ) : (
            <Tabs.Trigger key={id} value={id} className="pane-tab">
              <Icon size={15} aria-hidden />{label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {tools && <div className="pane-tools">{tools}</div>}
      </div>
      {tabs.map(({ id, content }) => (
        <Tabs.Content key={id} value={id} className="pane-content custom-scrollbar">{content}</Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
