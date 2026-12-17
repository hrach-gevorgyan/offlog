import type { Column, ProjectDoc, TaskDoc } from '../../types';
import { updateTask, groupDropSlot, positionFor, reorderColumns, getTaskById } from '../../db';
import { reloadTasks, showError } from '../../store';
import { confirmAction } from '../../confirm';
import { haptic } from '../../haptics';
import { moveSnapshot } from '../../completion';
import { openBlockersNote } from '../../shared/blockers';
import { offerMoveBack } from '../taskUndo';

interface BoardDragHost {
  project: () => ProjectDoc;
  /** The cards a status shows, filters applied. */
  tasksIn: (colId: string) => TaskDoc[];
  /** Every card of a status in its order, filters aside. */
  wholeIn: (colId: string) => TaskDoc[];
  /** What a status really holds, filters aside. */
  heldBy: (colId: string) => number;
  /** A reorder was saved. */
  onreordered: (updated: ProjectDoc) => void;
}

// Edge auto-scroll for touch drags. `.board`'s overflow-x:auto only
// responds to a real scroll gesture, which a single-finger drag
// (already busy carrying the card) can't also perform — without this,
// an off-screen column is unreachable on mobile. Nudges
// `.board.scrollLeft` a fixed amount per touchmove event while the
// finger sits within EDGE_ZONE px of either edge; touchmove already
// fires many times a second during a drag, so no rAF loop is needed.
const EDGE_ZONE = 60;
// Keep this small: touchmove fires at up to ~60Hz during a drag, so a
// larger step compounds into a fast, hard-to-control scroll.
const EDGE_SCROLL_SPEED = 6;

// Touch and mouse drag must track entirely separate task references:
// the desktop HTML5 dragstart/dragover/drop path guards on `dragTask`
// (`if (!dragTask) return`), and if a touch sequence writing into that
// same variable ends without onTouchEnd/onTouchCancel firing (the OS
// can swallow both when it takes over the gesture mid-drag), `dragTask`
// stays non-null forever with no touch listener left watching it —
// drag-and-drop then silently stops committing until a module reload.
// `isDragging()` below is the only thing that needs to know about both.
// A watchdog (touchDragWatchdog) force-clears touch state if a drag has
// been "active" implausibly long, as a second line of defense.
const TOUCH_DRAG_WATCHDOG_MS = 15_000;

// A finger lifts a card only after holding still, as a step does: a swipe
// that starts on a card scrolls the Board.
const HOLD_MS = 400, SLOP = 8;

// Where a drop at `y` lands in a status: before the first card whose middle
// is below it, else at the end. A gap between cards, or a card's menu button
// beside it, is the nearest place, not the end of the status.
export function indexAt(listEl: Element, y: number): number | null {
  for (const c of listEl.querySelectorAll<HTMLElement>('[data-task-idx]')) {
    const r = c.getBoundingClientRect();
    if (y < r.top + r.height / 2) return parseInt(c.dataset.taskIdx ?? '0');
  }
  return null;
}

/** The Board's drag and drop: cards and statuses by mouse, cards by touch. */
export class BoardDrag {
  // ── Card drag ──
  // Reactive so the dragged card fades while dragging and clears on drop.
  private dragTask = $state.raw<TaskDoc | null>(null);
  overColId = $state<string | null>(null);
  overIndex = $state<number | null>(null);   // insert-before index within column

  // ── Status drag (reorder) ──
  dragCol = $state<string | null>(null);
  overCol = $state<string | null>(null);

  // ── Touch drag ──
  private touchTask = $state.raw<TaskDoc | null>(null);
  touchGhost = $state.raw<HTMLElement | null>(null);
  private touchOffX = 0;
  private touchOffY = 0;
  boardEl = $state.raw<HTMLElement | null>(null);
  private touchDragWatchdog: ReturnType<typeof setTimeout> | null = null;

  private host: BoardDragHost;
  constructor(host: BoardDragHost) { this.host = host; }

  isDragging(task: TaskDoc): boolean {
    return this.dragTask?._id === task._id || this.touchTask?._id === task._id;
  }

  onCardDragStart = (e: DragEvent, task: TaskDoc) => {
    this.dragTask = task;
    (e.dataTransfer as DataTransfer).effectAllowed = 'move';
    e.stopPropagation();   // don't let column header's drag fire
    haptic('pickup');
  };

  onCardListDragOver = (e: DragEvent, colId: string) => {
    if (!this.dragTask) return;
    e.preventDefault();
    e.stopPropagation();
    this.overColId = colId;
    this.overIndex = indexAt(e.currentTarget as Element, e.clientY);
  };

  onCardDragOver = (e: DragEvent, colId: string, idx: number) => {
    if (!this.dragTask) return;
    e.preventDefault();
    e.stopPropagation();
    this.overColId = colId;
    this.overIndex = idx;
  };

  onCardListDrop = async (e: DragEvent, colId: string) => {
    if (!this.dragTask) return; // a dragged status: the column's own drop
    e.preventDefault();
    e.stopPropagation();

    await this.drop(this.dragTask, colId);
    this.dragTask = null;
    this.overColId = null;
    this.overIndex = null;
  };

  // A new place in the same status is put back as easily as it was made; a
  // new status can also advance a repeating task, so that offers Undo.
  private async drop(task: TaskDoc, colId: string) {
    // Another device may have deleted it while it was carried.
    const now = await getTaskById(task._id!);
    if (!now || now.deleted) { showError('Could not move task. It was deleted meanwhile.'); return; }
    const slot = groupDropSlot(this.host.tasksIn(colId), this.overIndex, task, this.host.wholeIn(colId));
    const before = moveSnapshot(task), columns = this.host.project().columns;
    const note = colId === columns.at(-1)?.id ? await openBlockersNote(task) : '';
    try {
      await updateTask(task._id!, { column_id: colId, position: await positionFor(slot) });
    } catch {
      showError('Could not move task. Please try again.');
      return;
    }
    haptic('drop');
    // A refresh failing after the write leaves the change saved: no error.
    await reloadTasks().catch(() => {});
    if (colId !== task.column_id) offerMoveBack(task, before, colId, columns, note);
  }

  onCardDragEnd = () => {
    this.dragTask = null;
    this.overColId = null;
    this.overIndex = null;
  };

  onColHeaderDragStart = (e: DragEvent, colId: string) => {
    this.dragCol = colId;
    (e.dataTransfer as DataTransfer).effectAllowed = 'move';
  };

  // A card over the rest of a status (its name, the space under a short
  // list) lands there too: before the first card below the pointer, else last.
  onColDragOver = (e: DragEvent, colId: string) => {
    if (this.dragTask) {
      e.preventDefault();
      this.overColId = colId;
      this.overIndex = indexAt(e.currentTarget as Element, e.clientY);
      return;
    }
    if (!this.dragCol || this.dragCol === colId) return;
    e.preventDefault();
    this.overCol = colId;
  };

  onColDragEnd = () => { this.dragCol = null; this.overCol = null; };

  /** A card carried off every status shows no place to land. */
  onBoardDragOver = (e: DragEvent) => {
    if (this.dragTask && !(e.target as Element | null)?.closest?.('.column')) { this.overColId = null; this.overIndex = null; }
  };
  onBoardDragLeave = (e: DragEvent) => {
    if (this.dragTask && !this.boardEl?.contains(e.relatedTarget as Node | null)) { this.overColId = null; this.overIndex = null; }
  };

  onColDrop = async (e: DragEvent, targetColId: string) => {
    if (this.dragTask) return this.onCardListDrop(e, targetColId);
    e.preventDefault();
    if (!this.dragCol || this.dragCol === targetColId) return;
    await this.moveStatus(this.dragCol, targetColId);
    this.dragCol = null;
    this.overCol = null;
  };

  /** Puts a status where another one is; a drop, and the header's arrows. */
  async moveStatus(colId: string, targetColId: string) {
    const project = this.host.project();
    const cols: Column[] = [...project.columns];
    const fromIdx = cols.findIndex(c => c.id === colId);
    const toIdx   = cols.findIndex(c => c.id === targetColId);
    const [moved] = cols.splice(fromIdx, 1);
    cols.splice(toIdx, 0, moved);
    // "Done" is positional — the LAST status is what counts as complete
    // (db.ts). So a drag that changes which status sits last silently
    // redefines done-ness in both directions at once: everything in the
    // new last column becomes done (dropping off Agenda/Dashboard/Focus
    // and cancelling its reminders), and everything in the old last
    // column comes back as not-done, possibly as a pile of overdue. So
    // confirm — but only when the last position actually changes.
    const oldLast = project.columns.at(-1);
    const newLast = cols.at(-1);
    if (oldLast && newLast && oldLast.id !== newLast.id) {
      const nowDone = this.host.heldBy(newLast.id);
      const nowUndone = this.host.heldBy(oldLast.id);
      const ok = await confirmAction(
        `"${newLast.name}" would become the last status, which is what counts as done. ` +
        `${nowDone} task${nowDone === 1 ? '' : 's'} in it will be treated as complete, and ${nowUndone} in "${oldLast.name}" will go back to not-done.`,
        { confirmLabel: 'Reorder' },
      );
      if (!ok) return;
    }
    try {
      const updated = await reorderColumns(project._id, cols);
      this.host.onreordered(updated);
    } catch {
      showError('Could not reorder statuses. Please try again.');
    }
  }

  private hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  private cancelHold() { if (this.hold) clearTimeout(this.hold.timer); this.hold = null; }

  onTouchStart = (e: TouchEvent, task: TaskDoc, el: HTMLElement) => {
    this.cancelHold();
    // A second finger is a pinch or a scroll, never a drag.
    if (e.touches.length > 1) { this.removeGhost(); this.resetTouchDragState(); return; }
    const t = e.touches[0];
    this.hold = { x: t.clientX, y: t.clientY, timer: setTimeout(() => { this.hold = null; this.lift(t.clientX, t.clientY, task, el); }, HOLD_MS) };
  };

  private lift(x: number, y: number, task: TaskDoc, el: HTMLElement) {
    this.touchTask = task;
    if (this.touchDragWatchdog) clearTimeout(this.touchDragWatchdog);
    this.touchDragWatchdog = setTimeout(() => {
      this.removeGhost();
      this.resetTouchDragState();
    }, TOUCH_DRAG_WATCHDOG_MS);
    const rect = el.getBoundingClientRect();
    this.touchOffX = x - rect.left;
    this.touchOffY = y - rect.top;
    const ghost = el.cloneNode(true) as HTMLElement;
    this.touchGhost = ghost;
    ghost.style.cssText = `position:fixed;pointer-events:none;z-index:9999;width:${rect.width}px;opacity:.8;box-shadow:0 8px 24px rgba(0,0,0,.18);border-radius:var(--r-l);left:${rect.left}px;top:${rect.top}px;transition:none;transform:rotate(1.5deg);`;
    document.body.appendChild(ghost);
    haptic('pickup');
  }

  onTouchMove = (e: TouchEvent) => {
    if (this.hold) {
      const t = e.touches[0];
      if (Math.hypot(t.clientX - this.hold.x, t.clientY - this.hold.y) > SLOP) this.cancelHold();
      return;
    }
    const ghost = this.touchGhost;
    if (!this.touchTask || !ghost) return;
    e.preventDefault();
    const touch = e.touches[0];
    ghost.style.left = (touch.clientX - this.touchOffX) + 'px';
    ghost.style.top  = (touch.clientY - this.touchOffY) + 'px';

    const boardEl = this.boardEl;
    if (boardEl) {
      const boardRect = boardEl.getBoundingClientRect();
      if (touch.clientX < boardRect.left + EDGE_ZONE) {
        boardEl.scrollLeft -= EDGE_SCROLL_SPEED;
      } else if (touch.clientX > boardRect.right - EDGE_ZONE) {
        boardEl.scrollLeft += EDGE_SCROLL_SPEED;
      }
    }

    ghost.style.display = 'none';
    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    ghost.style.display = '';
    if (!target) return;
    const was = `${this.overColId}:${this.overIndex}`;
    const cardEl  = target.closest('[data-task-idx]') as HTMLElement | null;
    const listEl  = target.closest('[data-col-id]')  as HTMLElement | null;
    if (cardEl && listEl) {
      this.overColId  = listEl.getAttribute('data-col-id');
      this.overIndex  = parseInt(cardEl.getAttribute('data-task-idx') ?? '0');
    } else if (listEl) {
      this.overColId  = listEl.getAttribute('data-col-id');
      this.overIndex  = indexAt(listEl, touch.clientY);
    }
    if (`${this.overColId}:${this.overIndex}` !== was) haptic('slot');
  };

  private removeGhost() {
    if (this.touchGhost) { this.touchGhost.remove(); this.touchGhost = null; }
  }

  private resetTouchDragState() {
    if (this.touchDragWatchdog) { clearTimeout(this.touchDragWatchdog); this.touchDragWatchdog = null; }
    this.touchTask = null;
    this.overColId = null;
    this.overIndex = null;
  }

  onTouchEnd = async () => {
    this.cancelHold();
    this.removeGhost();
    if (!this.touchTask) return;
    const colId = this.overColId;
    if (colId) await this.drop(this.touchTask, colId);
    this.resetTouchDragState();
  };

  // 'touchcancel' must be handled alongside 'touchend': the OS fires it
  // instead when a system gesture, notification-shade pull, or app
  // backgrounding interrupts the sequence, and leaving it unwired orphans
  // the drag ghost on screen permanently. A cancel means the gesture was
  // aborted, not completed — clean up state without committing whatever
  // column it happened to be over.
  onTouchCancel = () => {
    this.cancelHold();
    this.removeGhost();
    this.resetTouchDragState();
  };

  // touchGhost is appended straight to document.body (it must render
  // above the whole app, not just the Board's stacking context), so
  // it lives OUTSIDE Svelte's tree: unmounting the Board never
  // touches it, and navigating away mid-drag would leave it behind.
  // Hence this capture-phase document-level listener, which clears any
  // still-active touch drag on ANY touchend/touchcancel anywhere, not
  // just ones `.board` receives. Touch events are spec'd to keep
  // targeting the original element for the whole gesture, so it is
  // normally a no-op duplicate of onTouchEnd/onTouchCancel — it only
  // matters when the OS drops the board-level handlers for a gesture.
  private onDocumentTouchEnd = () => {
    // Deferred, not immediate: this fires in the capture phase, which
    // runs BEFORE `.board`'s own target/bubble-phase touchend/touchcancel
    // handler in the same event dispatch — resetting synchronously here
    // would wipe overColId/touchTask out from under a perfectly
    // normal drop before onTouchEnd gets to read them. Deferring lets the
    // normal handler run first; this then only acts if touchTask is STILL
    // set, i.e. genuinely orphaned.
    setTimeout(() => {
      if (!this.touchTask) return;
      this.removeGhost();
      this.resetTouchDragState();
    }, 0);
  };

  /** For onMount: listens for orphaned touch ends; the returned cleanup also
      drops a ghost still on screen. */
  attach() {
    document.addEventListener('touchend', this.onDocumentTouchEnd, true);
    document.addEventListener('touchcancel', this.onDocumentTouchEnd, true);
    return () => {
      document.removeEventListener('touchend', this.onDocumentTouchEnd, true);
      document.removeEventListener('touchcancel', this.onDocumentTouchEnd, true);
      this.cancelHold();
      this.removeGhost();
      if (this.touchDragWatchdog) clearTimeout(this.touchDragWatchdog);
    };
  }
}
