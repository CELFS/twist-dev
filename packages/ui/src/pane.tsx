import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import * as Tabs from '@radix-ui/react-tabs';

interface PaneTab {
  id: string;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
}

export function Pane({ label, tabs, value, onChange }: {
  label: string; tabs: [PaneTab, ...PaneTab[]]; value?: string; onChange?: (id: string) => void;
}) {
  return (
    <Tabs.Root className="pane" defaultValue={tabs[0].id} value={value} onValueChange={onChange}>
      <Tabs.List className="pane-tabs custom-scrollbar" aria-label={label}>
        {tabs.map(({ id, label, icon: Icon }) => (
          <Tabs.Trigger key={id} value={id} className="pane-tab">
            <Icon size={15} aria-hidden />{label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map(({ id, content }) => (
        <Tabs.Content key={id} value={id} className="pane-content custom-scrollbar">{content}</Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
