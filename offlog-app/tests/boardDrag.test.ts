import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/lib/haptics', () => ({ hapticDragStart: vi.fn(), hapticDragDrop: vi.fn() }));
vi.mock('../src/lib/db', () => ({ updateTask: vi.fn(), groupDropSlot: vi.fn(), positionFor: vi.fn(), reorderColumns: vi.fn(), getTaskById: vi.fn() }));
vi.mock('../src/lib/store', () => ({ reloadTasks: vi.fn(), showError: vi.fn() }));
import { BoardDrag, indexAt } from '../src/lib/desktop/kanban/boardDrag.svelte';
import type { TaskDoc } from '../src/lib/types';

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

// Cards stacked 50 px apart from y=0, each 40 px tall.
function status(n: number) {
  const list = document.createElement('div');
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div');
    c.dataset.taskIdx = String(i);
    c.getBoundingClientRect = () => ({ top: i * 50, height: 40, bottom: i * 50 + 40, left: 0, right: 200, width: 200, x: 0, y: i * 50, toJSON() {} });
    list.append(c);
  }
  document.body.append(list);
  return list;
}

describe('where a card dropped in a status lands', () => {
  // The gap between two cards, or a card's menu button, sent it to the end.
  it('in the gap between two cards: between them, not at the end', () => {
    expect(indexAt(status(4), 45)).toBe(1);
    expect(indexAt(status(4), 10)).toBe(0);
    expect(indexAt(status(4), 400)).toBeNull();
  });
});

describe('touch on a Board card', () => {
  const touch = (x: number, y: number, n = 1) => ({ touches: Array.from({ length: n }, () => ({ clientX: x, clientY: y })), preventDefault() {} }) as never as TouchEvent;
  const card = () => { const el = document.createElement('div'); el.getBoundingClientRect = () => ({ top: 0, left: 0, width: 200, height: 40, bottom: 40, right: 200, x: 0, y: 0, toJSON() {} }); document.body.append(el); return el; };
  const task = { _id: 'task:a', title: 'A' } as TaskDoc;

  // A swipe that started on a card picked it up and reordered the status.
  it('a finger that moves first scrolls and lifts nothing', () => {
    vi.useFakeTimers();
    const d = new BoardDrag({} as never);
    d.onTouchStart(touch(10, 10), task, card());
    d.onTouchMove(touch(10, 60));
    vi.advanceTimersByTime(600);
    expect(d.touchGhost).toBeNull();
    expect(d.isDragging(task)).toBe(false);
  });

  it('a finger held still lifts the card', () => {
    vi.useFakeTimers();
    const d = new BoardDrag({} as never);
    d.onTouchStart(touch(10, 10), task, card());
    vi.advanceTimersByTime(399);
    expect(d.touchGhost).toBeNull();
    vi.advanceTimersByTime(10);
    expect(d.touchGhost).not.toBeNull();
    expect(d.isDragging(task)).toBe(true);
    d.onTouchCancel();
    expect(document.body.querySelectorAll('div').length).toBe(1);
  });

  it('a second finger drops a lifted card without leaving a copy on screen', () => {
    vi.useFakeTimers();
    const d = new BoardDrag({} as never);
    d.onTouchStart(touch(10, 10), task, card());
    vi.advanceTimersByTime(450);
    d.onTouchStart(touch(10, 10, 2), task, card());
    expect(d.touchGhost).toBeNull();
    expect(d.isDragging(task)).toBe(false);
  });
});
