import { Keyboard } from 'lucide-react';
import { commandHint, contextCommands } from '@twist/core';
import { useLocale } from '@twist/i18n';
import type { ClientKind } from '@twist/types';
import { Modal } from '@twist/ui';
import { panelHint, panelKeys, quickOpenHint } from './layout';

type Row = [label: string, keys: string];
type Group = { title: string; note?: string; rows: Row[] };

function shortcutGroups(client: ClientKind, platform: string, click: string): Group[] {
  const mac = platform.startsWith('Mac');
  const linux = platform.startsWith('Linux');
  const mod = mac ? '⌘' : 'Ctrl+';
  const shift = mac ? '⇧' : 'Shift+';
  const alt = mac ? '⌥' : 'Alt+';
  const shifted = mac ? '⇧⌘' : 'Ctrl+Shift+';
  const shared = new Set<string>(contextCommands.text);
  function commands(context: 'editor' | 'text' | 'terminal') {
    return contextCommands[context].flatMap<Row>(id => {
      if (context === 'editor' && shared.has(id)) return [];
      const hint = commandHint(context, id, mac);
      if (!hint) return [];
      return [[id, id === 'editorCommands' ? hint + ' / ' + shifted + 'P' : hint]];
    });
  }

  return [
    { title: 'shortcutLayout', note: 'shortcutLayoutNote', rows: panelKeys.map(panel => [panel, panelHint(panel, mac)]) },
    { title: 'shortcutNavigation', rows: [
      ['shortcutResize', '← → / ↑ ↓'],
      ['shortcutResizeFast', shift + '← → / ' + shift + '↑ ↓'],
      ['shortcutResizeEnds', 'Home / End'],
      ['shortcutTabs', alt + '← / →'],
      ['shortcutCancel', 'Esc'],
      ['shortcutGraph', '↑ ↓ / Home / End'],
      ['shortcutHistory', '↑ / ↓'],
      ['shortcutMenu', mac ? '⇧F10' : 'Shift+F10 / Menu'],
    ] },
    { title: 'shortcutFiles', rows: [
      ...(client === 'desktop' && mac ? [['quickFiles', quickOpenHint] as Row] : []),
      ['shortcutResult', '↑ / ↓'],
      ['shortcutOpen', 'Enter'],
      ['shortcutDismiss', 'Esc'],
    ] },
    { title: 'shortcutDiff', rows: [
      ['search', mac ? '⌘F / Ctrl+F' : 'Ctrl+F'],
      ['nextMatch', 'Enter'],
      ['previousMatch', shift + 'Enter'],
      ['shortcutDiffClose', 'Esc'],
    ] },
    { title: 'shortcutText', note: 'shortcutTextNote', rows: commands('text') },
    { title: 'shortcutEditor', note: mac ? 'shortcutChordMac' : 'shortcutChord', rows: [
      ...commands('editor'),
      ['shortcutFind', mod + 'F'],
      ['shortcutReplace', mac ? '⌘⌥F' : 'Ctrl+H'],
      ['shortcutLine', 'Ctrl+G'],
      ['goToDefinition', 'F12 / ' + mod + click],
      ['findReferences', shift + 'F12'],
      ['shortcutBracket', shifted + '\\'],
      ['shortcutComment', mod + '/'],
      ['shortcutMoveLine', alt + '↑ / ↓'],
      ['shortcutCopyLine', (linux ? shifted : shift) + alt + '↑ / ↓'],
      ['shortcutDeleteLine', shifted + 'K'],
      ['shortcutCursor', (linux ? shift : mod) + alt + '↑ / ↓'],
      ['shortcutOneCursor', 'Esc'],
      ['shortcutNext', mod + 'D'],
      ['shortcutAll', shifted + 'L'],
      ['shortcutCursorUndo', mod + 'U'],
      ['shortcutAnchor', mod + 'K ' + mod + 'B'],
      ['shortcutSelectAnchor', mod + 'K ' + mod + 'K'],
      ['shortcutProblems', 'F8 / ' + shift + 'F8'],
      ['shortcutFix', mod + '.'],
    ] },
    { title: 'terminal', note: mac ? 'shortcutTerminalMac' : 'shortcutTerminal', rows: [
      ...commands('terminal'),
      ['shortcutTerminalLink', mod + click],
      ['shortcutInterrupt', 'Ctrl+C'],
      ['shortcutTerminalNext', 'Enter'],
      ['shortcutTerminalPrevious', shift + 'Enter'],
      ['shortcutTerminalClose', 'Esc'],
    ] },
    { title: 'records', rows: [
      ['recordNext', mod + 'Enter'],
      ['shortcutTask', 'Enter'],
    ] },
  ];
}

function ShortcutList({ client }: { client: ClientKind }) {
  const { t } = useLocale();
  return <div className="shortcut-list custom-scrollbar" role="region" aria-label={t('shortcuts')} tabIndex={0}>
    {shortcutGroups(client, navigator.platform, t('definitionClick')).map(group => <section key={group.title}>
      <h3 className="text-sm font-semibold">{t(group.title)}</h3>
      {group.note && <p className="muted">{t(group.note)}</p>}
      <dl>
        {group.rows.map(([label, keys]) => <div key={label}>
          <dt>{t(label)}</dt>
          <dd><kbd>{keys}</kbd></dd>
        </div>)}
      </dl>
    </section>)}
  </div>;
}

export function ShortcutPanel({ client }: { client: ClientKind }) {
  const { t } = useLocale();
  return <Modal title={t('shortcuts')} closeLabel={t('close')} description={t('shortcutHint', { client: t(client) })}
    trigger={<button type="button" className="action"><Keyboard size={16} aria-hidden />{t('shortcuts')}</button>}>
    <ShortcutList client={client} />
  </Modal>;
}
