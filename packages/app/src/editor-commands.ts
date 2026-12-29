import type { useLocale } from '@twist/i18n';
import type { locationActions } from './context-menu';
import type { EditorPosition } from '@twist/types';
import { type editor, KeyCode, KeyMod } from 'monaco-editor/editor';

type Tab = React.RefObject<EditorPosition | undefined>;
const lastEdits = new WeakMap<Tab, { lineNumber: number; column: number }>();

export function clearLastEdit(tab: Tab) {
  lastEdits.delete(tab);
}

export function editorCommands(view: editor.IStandaloneCodeEditor, t: ReturnType<typeof useLocale>['t'],
  tab?: Tab, save?: () => void, locations?: ReturnType<typeof locationActions>) {
  const mac = navigator.platform.startsWith('Mac');
  const actions: { dispose: () => void }[] = [];
  // Standalone quick access lists editor actions, excluding core commands such as undo.
  for (const [command, label, keybinding, group] of [
    ['undo', t('editorUndo'), KeyMod.CtrlCmd | KeyCode.KeyZ, '1_do'],
    ['redo', t('editorRedo'), KeyMod.CtrlCmd | (mac ? KeyMod.Shift | KeyCode.KeyZ : KeyCode.KeyY), '1_do'],
    ['editor.action.selectAll', t('editorSelectAll'), KeyMod.CtrlCmd | KeyCode.KeyA, '9_select'],
  ] as const) {
    actions.push(view.addAction({
      id: 'twist.' + command, label, contextMenuGroupId: group, contextMenuOrder: actions.length + 1,
      precondition: command === 'editor.action.selectAll' ? undefined : '!editorReadonly',
      keybindings: [keybinding], keybindingContext: 'editorTextFocus',
      run: target => {
        if (target.inComposition) return;
        target.focus();
        target.trigger('keyboard', command, null);
      },
    }));
  }
  for (const [id, run] of Object.entries(locations ?? {})) {
    if (!run) continue;
    actions.push(view.addAction({
      id: 'twist.' + id, label: t(id), contextMenuGroupId: '8_location', contextMenuOrder: actions.length,
      run: target => { if (!target.inComposition) run(); },
    }));
  }
  for (const enable of [true, false]) {
    actions.push(view.addAction({
      id: enable ? 'twist.columnSelectionOn' : 'twist.columnSelectionOff',
      label: enable ? t('editorColumnOn') : t('editorColumnOff'),
      precondition: enable ? '!editorColumnSelection' : 'editorColumnSelection',
      run: target => {
        if (target.inComposition) return;
        target.updateOptions({ columnSelection: enable });
        target.focus();
      },
    }));
  }
  if (tab) {
    const available = view.createContextKey('twistHasLastEdit', lastEdits.has(tab));
    actions.push(view.onDidChangeModelContent(event => {
      const point = view.getPosition();
      if (event.isFlush || !point) lastEdits.delete(tab);
      else lastEdits.set(tab, point);
      available.set(lastEdits.has(tab));
    }));
    actions.push(view.addAction({
      id: 'twist.lastEdit', label: t('editorLastEdit'), precondition: 'twistHasLastEdit',
      // Release Command before Q on macOS to avoid the application quit accelerator.
      keybindings: [KeyMod.chord(KeyMod.CtrlCmd | KeyCode.KeyK, mac ? KeyCode.KeyQ : KeyMod.CtrlCmd | KeyCode.KeyQ)],
      keybindingContext: 'editorTextFocus',
      run: target => {
        const point = lastEdits.get(tab);
        if (!point || target.inComposition) return;
        target.setPosition(point);
        target.revealPositionInCenterIfOutsideViewport(point);
        target.focus();
      },
    }));
  }
  if (save) actions.push(view.addAction({
    id: 'twist.save', label: t('save'), keybindings: [KeyMod.CtrlCmd | KeyCode.KeyS],
    precondition: '!editorReadonly', keybindingContext: 'editorTextFocus',
    run: target => { if (!target.inComposition) save(); },
  }));
  return () => actions.forEach(action => action.dispose());
}
