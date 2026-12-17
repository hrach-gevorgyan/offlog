import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import { closeOnBack, closeAll, discardTop, dropLayer, releaseLayer, openLayers, isTopLayer } from '../src/lib/modalStack';

// modalStack.ts is pure JS with no Svelte/DOM dependency beyond
// window.history/popstate (see its own header comment) — a real target
// for unit coverage without mounting any component.
//
// No beforeEach reset here: jsdom's history.back() doesn't resolve
// synchronously (real browsers process history navigation asynchronously
// too), so a naive `while (history.state) history.back()` cleanup loop
// spins forever waiting for state that never updates in time — it isn't
// a real fix, just an OOM waiting to happen. Each test instead pushes and
// pops exactly the entries it creates, which is self-balancing regardless
// of whatever depth earlier tests in the file left behind.
//
// Tests dispatch synthetic PopStateEvents rather than relying on real
// history.back() timing (jsdom doesn't fire popstate from it reliably) —
// but unlike before 2026-07-17, the dispatched event's `state` now has to
// carry a real offlogDepth, since that's what onPopState uses to decide
// how many layers to close. `history.state` right after a given
// closeOnBack() call IS that layer's real stamped state (pushState is
// synchronous in jsdom even though back() isn't), so tests capture it
// there rather than constructing it by hand.
describe('modalStack', () => {
  it('openLayers follows the stack through open, back, discard and closeAll', () => {
    closeAll();
    expect(get(openLayers)).toBe(0);
    closeOnBack(vi.fn());
    const s1 = history.state;
    closeOnBack(vi.fn());
    expect(get(openLayers)).toBe(2);
    window.dispatchEvent(new PopStateEvent('popstate', { state: s1 }));
    expect(get(openLayers)).toBe(1);
    closeOnBack(vi.fn());
    discardTop();
    expect(get(openLayers)).toBe(1);
    closeAll();
    expect(get(openLayers)).toBe(0);
  });

  it('a layer opened by a closing layer stays open (Welcome → Connect opening Sync)', () => {
    closeAll();
    const base = history.state;
    let next: (() => void) | null = null;
    closeOnBack(() => { next = closeOnBack(vi.fn()); });
    window.dispatchEvent(new PopStateEvent('popstate', { state: base }));
    expect(next).not.toBeNull();
    expect(isTopLayer(next)).toBe(true);
    expect(get(openLayers)).toBe(1);
    closeAll();
  });

  // Quick Add opened within a moment of Escape on a task was closed by the
  // task's late Back, losing what was typed.
  it('a layer opened while the one below is still closing stays open when that Back never arrives', () => {
    closeAll();
    vi.useFakeTimers();
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const closeA = vi.fn(), closeB = vi.fn();
    const reqA = closeOnBack(closeA);
    reqA();
    const reqB = closeOnBack(closeB);
    vi.advanceTimersByTime(500);
    expect(closeA).toHaveBeenCalledOnce();
    expect(closeB).not.toHaveBeenCalled();
    expect(isTopLayer(reqB)).toBe(true);
    back.mockRestore();
    vi.useRealTimers();
    closeAll();
  });

  it.each([['on the closing layer', true], ['below it', false]])('a layer opened while the one below is still closing stays open (late Back lands %s)', (_, onOld) => {
    closeAll();
    vi.useFakeTimers();
    const back = vi.spyOn(history, 'back').mockImplementation(() => {});
    const base = history.state;
    const closeA = vi.fn(), closeB = vi.fn();
    const reqA = closeOnBack(closeA);
    const stateA = history.state;
    reqA();
    const reqB = closeOnBack(closeB);
    window.dispatchEvent(new PopStateEvent('popstate', { state: onOld ? stateA : base }));
    vi.advanceTimersByTime(500);
    expect(closeA).toHaveBeenCalledOnce();
    expect(closeB).not.toHaveBeenCalled();
    expect(isTopLayer(reqB)).toBe(true);
    expect(get(openLayers)).toBe(1);
    // The next Back is B's own and closes it.
    window.dispatchEvent(new PopStateEvent('popstate', { state: base }));
    expect(closeB).toHaveBeenCalledOnce();
    back.mockRestore();
    vi.useRealTimers();
    closeAll();
  });

  it('closes the top layer (LIFO) on back, leaving lower layers untouched', () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    closeOnBack(closeA);
    const stateAfterA = history.state;
    closeOnBack(closeB);

    window.dispatchEvent(new PopStateEvent('popstate', { state: stateAfterA }));
    expect(closeB).toHaveBeenCalledOnce();
    expect(closeA).not.toHaveBeenCalled();

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(closeA).toHaveBeenCalledOnce();
  });

  it('closes every skipped layer when the browser coalesces multiple back() calls into one popstate (2026-07-17 regression)', () => {
    // The bug this guards: rapid open/close/open on the same overlay (or
    // any two closeOnBack layers) can issue two history.back() calls
    // close enough together that the browser fires only one popstate,
    // landing straight past an intermediate layer's own state. The old
    // "pop exactly one stack entry per popstate" logic left that skipped
    // layer's component mounted forever with an already-spent
    // requestClose — stuck, no way to close it. A single landed-past-both
    // popstate must now close both, in LIFO order.
    const closeA = vi.fn();
    const closeB = vi.fn();
    closeOnBack(closeA);
    closeOnBack(closeB);

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(closeB).toHaveBeenCalledOnce();
    expect(closeA).toHaveBeenCalledOnce();
    expect(closeB.mock.invocationCallOrder[0]).toBeLessThan(closeA.mock.invocationCallOrder[0]);
  });

  it('a dropped layer history slot counts as the entry below it, so back stops there', () => {
    const closeScreen = vi.fn(), closeSel = vi.fn(), closeTop = vi.fn();
    closeOnBack(closeScreen);
    const screenState = history.state;
    const sel = closeOnBack(closeSel);
    const selState = history.state;
    closeOnBack(closeTop);
    dropLayer(sel); // its owner was unmounted under the top layer
    // Back from the top layer lands on the dropped slot:
    window.dispatchEvent(new PopStateEvent('popstate', { state: selState }));
    expect(closeTop).toHaveBeenCalledOnce();
    expect(closeScreen).not.toHaveBeenCalled(); // not skipped past
    expect(closeSel).not.toHaveBeenCalled();
    window.dispatchEvent(new PopStateEvent('popstate', { state: screenState }));
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(closeScreen).toHaveBeenCalledOnce();
  });

  it('requestClose() (the returned function) is exactly history.back(), never a direct stack pop', () => {
    // The module's own header comment is explicit that requestClose must
    // ONLY navigate — popping the stack anywhere but the popstate handler
    // desyncs it from the pending navigation. jsdom doesn't reliably fire
    // a real 'popstate' from history.back() (real browsers do this
    // asynchronously too), so this asserts the actual contract — that
    // requestClose delegates to history.back() — via a spy, rather than
    // waiting on browser-navigation timing vitest can't control.
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const close = vi.fn();
    const requestClose = closeOnBack(close);
    requestClose();
    expect(backSpy).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled(); // only the popstate handler may call this
    backSpy.mockRestore();
    // Its Back never lands here; a layer still closing must not outlive the test.
    closeAll();
  });

  it('discardTop() removes the top entry without calling its close callback or navigating', () => {
    const closeA = vi.fn();
    const closeB = vi.fn();
    closeOnBack(closeA);
    const stateAfterA = history.state;
    closeOnBack(closeB);

    discardTop(); // simulates B's overlay being replaced by a new one, not dismissed

    // B's own pushed history entry is still physically there (inert) --
    // landing back on A's own state (one real back press from here)
    // correctly leaves A open rather than closing it, since A is still
    // the (only) live layer at that point.
    window.dispatchEvent(new PopStateEvent('popstate', { state: stateAfterA }));
    expect(closeA).not.toHaveBeenCalled();
    expect(closeB).not.toHaveBeenCalled();

    // A further back press (past B's now-unwound orphaned slot) closes A.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(closeA).toHaveBeenCalledOnce();
    expect(closeB).not.toHaveBeenCalled();
  });

  it('isTopLayer() is true only for the most recently opened live layer', () => {
    const requestA = closeOnBack(vi.fn());
    const stateAfterA = history.state;
    expect(isTopLayer(requestA)).toBe(true);

    const requestB = closeOnBack(vi.fn());
    expect(isTopLayer(requestB)).toBe(true);
    expect(isTopLayer(requestA)).toBe(false);

    window.dispatchEvent(new PopStateEvent('popstate', { state: stateAfterA }));
    expect(isTopLayer(requestB)).toBe(false);
    expect(isTopLayer(requestA)).toBe(true);

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(isTopLayer(requestA)).toBe(false);
  });

  it('isTopLayer() is false for a null or unknown handle', () => {
    expect(isTopLayer(null)).toBe(false);
    expect(isTopLayer(() => {})).toBe(false);
  });
});

// Keyboard users land back where they were, not on <body>.
describe('modalStack focus return', () => {
  it('closing a layer gives focus back to what opened it', async () => {
    closeAll();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const before = history.state;
    const panelInput = document.createElement('input');
    closeOnBack(() => panelInput.remove());
    document.body.appendChild(panelInput);
    panelInput.focus();
    window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
    await new Promise(r => setTimeout(r, 0));
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('never re-focuses a text field (the phone keyboard would pop up)', async () => {
    closeAll();
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    const before = history.state;
    closeOnBack(() => {});
    field.blur();
    window.dispatchEvent(new PopStateEvent('popstate', { state: before }));
    await new Promise(r => setTimeout(r, 0));
    expect(document.activeElement).not.toBe(field);
    field.remove();
  });
});

it('a layer destroyed without closing leaves the stack, and Back still closes only what is above it', () => {
  closeAll();
  const below = vi.fn(), gone = vi.fn(), next = vi.fn();
  closeOnBack(below);
  const req = closeOnBack(gone);
  const goneState = history.state;
  closeOnBack(next);
  expect(releaseLayer(req)).toBe(true);
  expect(releaseLayer(req)).toBe(false);
  expect(get(openLayers)).toBe(2);
  window.dispatchEvent(new PopStateEvent('popstate', { state: goneState }));
  expect(next).toHaveBeenCalledTimes(1);
  expect(below).not.toHaveBeenCalled();
  expect(gone).not.toHaveBeenCalled();
  closeAll();
});
