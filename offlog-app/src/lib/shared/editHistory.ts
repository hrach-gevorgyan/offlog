// Undo/redo for the note editor. Typing and deleting group into one step
// while keys come within `delay` ms of each other; a space typed after a
// word starts a new step, so undo takes back a word at a time. Typing somewhere
// else starts one too.

export interface Snapshot { text: string; start: number; end: number }
export type EditKind = 'type' | 'delete' | 'other';

const LIMIT = 300;

export class EditHistory {
  private done: Snapshot[] = [];
  private undone: Snapshot[] = [];
  private lastKind: EditKind | '' = '';
  private lastAt = 0;
  private caret = -1; // where the last edit left the cursor

  constructor(private delay = 500, private now: () => number = () => Date.now()) {}

  /** Call for every change, with the state it changes from. */
  record(before: Snapshot, kind: EditKind, inserted = ''): void {
    const t = this.now();
    const wordBreak = kind === 'type' && /^\s/.test(inserted) && /\S$/.test(before.text.slice(0, before.start));
    const join = kind !== 'other' && kind === this.lastKind && t - this.lastAt < this.delay && !wordBreak
      && (kind === 'type' ? before.start === this.caret : Math.abs(before.start - this.caret) <= 1) && this.done.length > 0;
    if (!join) {
      this.done.push(before);
      if (this.done.length > LIMIT) this.done.shift();
    }
    this.undone = [];
    this.lastKind = kind;
    this.lastAt = t;
    this.caret = kind === 'type' ? before.start + inserted.length : before.start;
  }

  undo(current: Snapshot): Snapshot | null {
    const s = this.done.pop();
    if (!s) return null;
    this.undone.push(current);
    this.lastKind = '';
    return s;
  }

  redo(current: Snapshot): Snapshot | null {
    const s = this.undone.pop();
    if (!s) return null;
    this.done.push(current);
    this.lastKind = '';
    return s;
  }

  reset(): void {
    this.done = [];
    this.undone = [];
    this.lastKind = '';
  }
}
