import type { editor } from 'monaco-editor/editor';
import type { FileTab } from './file-tabs';

type Key = FileTab['position'];

// Keep only detached models with usable history. An independently reopened path gets a new key.
export class EditorModels {
  private idle = new Map<Key, editor.ITextModel>();
  private open = new Set<Key>();

  retain(keys: Key[]) {
    this.open = new Set(keys);
    for (const [key, model] of this.idle) {
      if (!this.open.has(key)) {
        this.idle.delete(key);
        model.dispose();
      }
    }
  }

  take(key: Key, text: string, language: string | undefined) {
    const model = this.idle.get(key);
    if (!model) return;
    this.idle.delete(key);
    if (model.getValue() === text && model.getLanguageId() === (language ?? 'plaintext')) return model;
    model.dispose();
  }

  release(key: Key, model: editor.ITextModel) {
    if (!this.open.has(key) || !(model.canUndo() || model.canRedo())) return model.dispose();
    model.pushStackElement();
    this.idle.set(key, model);
    if (this.idle.size > 8) {
      const oldest = this.idle.keys().next().value!;
      this.idle.get(oldest)!.dispose();
      this.idle.delete(oldest);
    }
  }
}
