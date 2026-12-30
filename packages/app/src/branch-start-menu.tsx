import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Cloud, Folder, GitBranch } from 'lucide-react';
import { useLocale } from '@twist/i18n';
import type { GraphBranch } from '@twist/types';
import { DropdownMenu as Menu, MenuSearch } from '@twist/ui';
import { branchTree } from './graph-browser';

function BranchFolder({ name, group, depth, reveal, filtering }: {
  name: string; group: ReturnType<typeof branchTree>; depth: number; reveal: string[][]; filtering: boolean;
}) {
  const { t } = useLocale();
  const [expanded, expand] = useState(!depth || reveal.length > 0);
  const open = filtering || expanded;
  const Arrow = open ? ChevronDown : ChevronRight;
  const indent = (level: number) => ({ paddingInlineStart: 8 + Math.min(level * 14, 100) });
  return <>
    <Menu.Item className="menu-item" style={indent(depth)} textValue={name} aria-expanded={open} disabled={filtering}
      onSelect={event => { event.preventDefault(); expand(!open); }}>
      <Arrow size={14} aria-hidden />{!!depth && <Folder size={14} aria-hidden />}
      <bdi className="truncate">{name}</bdi>
    </Menu.Item>
    {open && <>
      {[...group.folders].map(([part, folder]) => <BranchFolder key={part} name={part} group={folder}
        depth={depth + 1} filtering={filtering} reveal={reveal.filter(path => path[0] === part).map(path => path.slice(1))} />)}
      {group.refs.map(branch => {
        const Icon = branch.local ? GitBranch : Cloud;
        return <Menu.RadioItem key={branch.refId} className="menu-item" style={indent(depth + 1)}
          value={branch.target} textValue={branch.name} title={branch.name} aria-current={branch.current}
          aria-label={branch.current ? branch.name + ' · ' + t('branchCurrent') : branch.name}>
          <Icon size={14} aria-hidden />
          <bdi className="min-w-0 flex-1 truncate">{branch.name.split('/').at(-1)}</bdi>
          {branch.current && <span className="shrink-0 text-xs text-[var(--accent)]">{t('branchCurrent')}</span>}
          <code className="muted">{branch.oid.slice(0, 8)}</code>
          <Menu.ItemIndicator forceMount className="shrink-0 data-[state=unchecked]:invisible">
            <Check size={14} aria-hidden />
          </Menu.ItemIndicator>
        </Menu.RadioItem>;
      })}
    </>}
  </>;
}

interface BranchStartProps {
  branches: GraphBranch[]; selected?: GraphBranch; choose: (target: string) => void;
}

function BranchChoices({ branches, selected, choose, filtering }: BranchStartProps & { filtering: boolean }) {
  const { t } = useLocale();
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!filtering) group.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected?.target, filtering]);
  return <Menu.RadioGroup ref={group} value={selected?.target} onValueChange={choose}>
    {[true, false].map(local => {
      const items = branches.filter(branch => branch.local === local);
      const reveal = items.filter(branch => branch.current || branch.target === selected?.target);
      return !!items.length && <BranchFolder key={String(local)} name={t(local ? 'graphLocal' : 'graphRemote')}
        depth={0} filtering={filtering} group={branchTree(items)} reveal={reveal.map(branch => branch.name.split('/'))} />;
    })}
  </Menu.RadioGroup>;
}

export function BranchStartMenu(props: BranchStartProps) {
  const { t } = useLocale();
  const { selected } = props;
  const Icon = selected?.local ? GitBranch : Cloud;
  return <Menu.Root>
    <Menu.Trigger className="select-menu" aria-label={t('graphStartAt')} title={selected?.name}>
      {selected && <Icon size={14} className="shrink-0" aria-hidden />}
      <bdi className="min-w-0 flex-1 truncate text-left">{selected?.name ?? t('graphChooseBranch')}</bdi>
      <ChevronDown size={14} className="shrink-0" aria-hidden />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Content className="popup panel custom-scrollbar w-[min(400px,94vw)]" align="start" sideOffset={5} collisionPadding={8}>
        <MenuSearch search={{ label: t('findBranch'), empty: t('noMatches') }} items={props.branches} text={branch => branch.name}>
          {(branches, filtering) => <BranchChoices {...props} branches={branches} filtering={filtering} />}
        </MenuSearch>
      </Menu.Content>
    </Menu.Portal>
  </Menu.Root>;
}
