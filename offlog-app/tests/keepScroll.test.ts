import { describe, expect, it } from 'vitest';
import { saveScroll, restoreScroll } from '../src/lib/phone/keepScroll';

// A scroller whose content grows as rows are drawn: scrollTop is held to the
// room there is, as a browser does.
function screen(room = { max: 10_000 }) {
  const root = document.createElement('div');
  const list = document.createElement('div');
  list.style.overflowY = 'auto';
  let top = 0;
  Object.defineProperty(list, 'scrollTop', { get: () => top, set: (v: number) => { top = Math.max(0, Math.min(v, room.max)); } });
  root.append(document.createElement('header'), list);
  document.body.append(root);
  return { root, list, room };
}
const frames = (n: number) => new Promise<void>(r => { let i = 0; const f = () => (++i >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

// Back on the phone always threw the list to the top.
describe('keepScroll', () => {
  it('puts a list back where it was, waiting for its rows to be drawn', async () => {
    const before = screen();
    before.list.scrollTop = 4200;
    saveScroll('home:2:project:p', before.root);
    before.root.remove();

    const after = screen({ max: 900 });
    restoreScroll('home:2:project:p', after.root);
    expect(after.list.scrollTop).toBe(900);
    after.room.max = 5000;
    await frames(3);
    expect(after.list.scrollTop).toBe(4200);
  });

  it('a touch hands the list back to the person at once', async () => {
    const before = screen();
    before.list.scrollTop = 3000;
    saveScroll('agenda:1:agenda:', before.root);
    const after = screen({ max: 100 });
    restoreScroll('agenda:1:agenda:', after.root);
    after.list.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    after.room.max = 5000;
    await frames(3);
    expect(after.list.scrollTop).toBe(100);
  });

  it('is used once: a later visit starts at the top', async () => {
    const a = screen();
    a.list.scrollTop = 800;
    saveScroll('search:1:search:', a.root);
    restoreScroll('search:1:search:', screen().root);
    const again = screen();
    restoreScroll('search:1:search:', again.root);
    expect(again.list.scrollTop).toBe(0);
  });
});
