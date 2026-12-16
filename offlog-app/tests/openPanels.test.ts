import { describe, expect, it, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
vi.mock('../src/lib/store', () => ({ showError: vi.fn() }));
import { LazyModal } from '../src/lib/desktop/settings/lazyModal.svelte';
import { underPanel } from '../src/lib/desktop/openPanels';
import { closeOnBack, closeAll, discardTop, isTopLayer } from '../src/lib/modalStack';

const settle = () => new Promise(r => setTimeout(r, 30));
beforeEach(async () => { closeAll(); await settle(); });

// What the mounted panel does: its own layer, and `closed` after its exit.
const mount = () => { let shut = false; const close = closeOnBack(() => { shut = true; }); return { close, shut: () => shut }; };

describe('LazyModal', () => {
  it('asked for again while it is on its way out, it opens again once gone', async () => {
    const m = new LazyModal(async () => 'comp', 'x');
    await m.open();
    const first = mount();
    await m.open();
    expect(m.session).toBe(1);
    first.close(); await settle();
    await m.open(); // the exit still plays
    expect(m.session).toBe(1);
    m.closed(); await settle();
    expect([m.show, m.session]).toEqual([true, 2]);
  });

  it('asked for while it stays open, nothing is remembered', async () => {
    const m = new LazyModal(async () => 'comp', 'x');
    await m.open();
    const first = mount();
    await m.open(); // the tray's Settings, with Settings already open
    first.close(); await settle();
    m.closed(); await settle();
    expect(m.show).toBe(false);
  });
});

describe('a task window and the panels', () => {
  it('goes under a panel opened after it, and back on top once that closes', async () => {
    const task = underPanel();
    const m = new LazyModal(async () => 'comp', 'x');
    expect(get(task)).toBe(false);
    await m.open();
    expect(get(task)).toBe(true);
    expect(get(underPanel())).toBe(false); // a task opened from inside it
    m.closed();
    expect(get(task)).toBe(false);
  });
});

describe('a palette replaced by a panel', () => {
  it('leaves the task underneath open when the panel closes, and both close in turn', async () => {
    const open: string[] = ['task', 'palette', 'settings'];
    const layer = (name: string) => closeOnBack(() => { open.splice(open.indexOf(name), 1); });
    const task = layer('task');
    layer('palette');
    discardTop(); open.splice(1, 1);
    const settings = layer('settings');
    settings(); await settle();
    expect(open).toEqual(['task']);
    expect(isTopLayer(task)).toBe(true);
    task(); await settle();
    expect(open).toEqual([]);
  });
});
