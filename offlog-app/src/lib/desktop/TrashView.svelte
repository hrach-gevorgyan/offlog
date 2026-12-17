<script lang="ts">
  import { ICON } from '../shared/iconPaths';
  import { onMount, tick } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { panelIn, panelOut, panelScrimIn, panelScrimOut, exitMs } from '../motion';
  import { getAllDeletedTasks, undoDelete, deleteForever, emptyTrash, subscribe } from '../db';
  import { reloadTasks, showError } from '../store';
  import { confirmAction } from '../confirm';
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { trapFocus } from '../focusTrap';
  import { timeAgo } from '../utils';
  import type { TaskDoc } from '../types';

  interface Props {
    onclose?: () => void;
  }

  let { onclose }: Props = $props();
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });

    // Closing hides the markup first and only tells the parent once the outro
  // has played -- the parent's {#if} destroys this component the instant it
  // hears, which would cut the exit off before its first frame.
  //
  // modalStack is deliberately untouched: closeOnBack() still runs
  // history.back() immediately and unwinds its own entry, so back-button
  // behaviour is identical. Only the parent notification waits.
  //
  // The duration is read HERE, at close time, so Reduce Motion is honoured
  // even if it was switched on after this modal opened.
  const requestClose = closeOnBack(() => {
    __introReady = false;
    setTimeout(() => onclose?.(), exitMs.panel(560));
  });

  type TrashedTask = TaskDoc & { project_name?: string };

  let items = $state.raw<TrashedTask[]>([]);
  let emptying = $state(false);
  let restoringAll = $state(false);

  async function load() { items = await getAllDeletedTasks(); }

  onMount(() => {
    load();
    const unsub = subscribe(() => load());
    return unsub;
  });

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented && isTopLayer(requestClose)) requestClose();
  }

  // A task whose project was deleted is hard-removed with it, so its doc is
  // gone and no amount of retrying brings it back. Saying "try again" for
  // that invites a pointless loop.
  const isGoneForever = (e: unknown) =>
    (e as { status?: number; name?: string })?.status === 404 ||
    (e as { name?: string })?.name === 'not_found';

  // The pressed row is gone after a restore or delete: the keyboard goes on
  // to the row that took its place, or to Close when none is left.
  let listEl = $state<HTMLElement>();
  async function keepFocus(index: number) {
    await tick();
    // Lost: on <body>, or on the panel itself, where focusTrap puts it.
    const panel = listEl?.closest<HTMLElement>('.panel'), a = document.activeElement;
    if (a && a !== document.body && a !== panel) return;
    const rows = listEl?.querySelectorAll<HTMLElement>('.restore-btn') ?? [];
    (rows[Math.min(index, rows.length - 1)] ?? panel?.querySelector<HTMLElement>('.close-btn'))?.focus();
  }

  async function restore(id: string) {
    const at = items.findIndex(t => t._id === id);
    try {
      await undoDelete(id);
      await reloadTasks();
      await load();
      await keepFocus(at);
    } catch (e) {
      if (isGoneForever(e)) {
        showError('That task no longer exists — it was removed permanently.');
        await load();
      } else {
        showError('Could not restore task. Please try again.');
      }
    }
  }

  async function removeForever(t: TrashedTask) {
    if (!(await confirmAction(`Permanently delete "${t.title}"? This can't be undone.`, { danger: true, confirmLabel: 'Delete forever' }))) return;
    try {
      const at = items.indexOf(t);
      await deleteForever(t._id!);
      await load();
      await keepFocus(at);
    } catch {
      showError('Could not delete task. Please try again.');
    }
  }

  async function restoreAll() {
    if (!items.length) return;
    if (!(await confirmAction(`Restore all ${items.length} item${items.length === 1 ? '' : 's'} from the Recycle bin?`, { confirmLabel: 'Restore all' }))) return;
    restoringAll = true;
    // Per task, not one try around the loop: a single failure must not abort
    // the rest and leave every task after it in the Recycle bin.
    // Counted from the list as it was when asked: a reload meanwhile
    // replaces items.
    const list = items;
    let failed = 0;
    try {
      for (const t of list) {
        try { await undoDelete(t._id!); } catch { failed++; }
      }
      await reloadTasks();
      await load();
      if (failed) showError(`Restored ${list.length - failed} of ${list.length}. ${failed} could not be restored.`);
    } catch {
      showError('Could not restore some tasks. Please try again.');
    } finally {
      restoringAll = false;
    }
  }

  async function emptyAll() {
    if (!items.length) return;
    if (!(await confirmAction(`Permanently delete ${items.length === 1 ? 'the 1 item' : `all ${items.length} items`} in the Recycle bin? This can't be undone.`, { danger: true, confirmLabel: 'Empty Recycle bin' }))) return;
    emptying = true;
    try {
      await emptyTrash();
      await load();
    } catch {
      showError('Could not empty the Recycle bin. Please try again.');
    } finally {
      emptying = false;
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown}/>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
{#if __introReady}
<div class="scrim" onclick={(e) => { if (e.target === e.currentTarget) requestClose(); }} in:fade={panelScrimIn(560)} out:fade={panelScrimOut(560)}></div>

<div class="panel" role="dialog" aria-modal="true" aria-label="Recycle bin" use:trapFocus in:fly={panelIn(560)} out:fly={panelOut(560)}>
  <div class="panel-head">
    <h2 class="panel-title">Recycle bin</h2>
    {#if items.length > 0}
      <button class="restore-all-btn" onclick={restoreAll} disabled={restoringAll || emptying}>{restoringAll ? 'Restoring…' : 'Restore all'}</button>
      <button class="clear-btn" onclick={emptyAll} disabled={emptying || restoringAll}>{emptying ? 'Emptying…' : 'Empty'}</button>
    {/if}
    <button class="close-btn" onclick={() => requestClose()} aria-label="Close">✕</button>
  </div>

  <div class="rc-sub">{items.length} deleted task{items.length === 1 ? '' : 's'} · auto-removed after 3 months</div>

  <div class="item-list" bind:this={listEl}>
    {#if items.length === 0}
      <div class="empty">The Recycle bin is empty. Deleted tasks show up here and can be restored, or removed for good.</div>
    {:else}
      <div class="item-rows">
        {#each items as t (t._id)}
          <div class="item-row">
            <div class="item-main">
              <span class="item-title">{t.title}</span>
              {#if t.project_name}<span class="item-proj">{t.project_name}</span>{/if}
            </div>
            <span class="item-time">{timeAgo(t.updated_at)}</span>
            <div class="item-actions">
            <button class="restore-btn" onclick={() => restore(t._id!)} aria-label="Restore {t.title}">Restore</button>
            <button class="forever-btn" onclick={() => removeForever(t)} title="Delete forever" aria-label="Delete forever: {t.title}">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg>
            </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
{/if}

<style>
  /* .scrim is defined globally in app.css */

  .panel {
    position: fixed; top: var(--chrome-top); right: 0; bottom: 0; width: min(560px, 100vw);
    background: var(--bg); border-left: 1px solid var(--glass-edge);
    box-shadow: var(--elev-3-side); z-index: 402;
    display: flex; flex-direction: column;
    padding-top: env(safe-area-inset-top, 0px);
  }

  .panel-head {
    display: flex; align-items: center; gap: 8px;
    padding: 20px 24px 4px; border-bottom: none; flex-shrink: 0;
  }
  .panel-title { margin: 0; font-size: var(--fs-xl); font-weight: 700; flex: 1; letter-spacing: -.015em; }

  .rc-sub {
    padding: 0 24px 16px; font-size: var(--fs-s); color: var(--faint);
    flex-shrink: 0;
  }

  /* The task window's round buttons. */
  /* The confirm box's pills: outlined for the action, red-tinted (never
     solid) when it deletes. */
  .clear-btn {
    background: color-mix(in srgb, var(--danger) 10%, transparent); border: 1px solid color-mix(in srgb, var(--danger) 42%, transparent); border-radius: 999px;
    cursor: pointer; font-size: var(--fs-s); font-weight: 600; color: var(--overdue-ink);
    height: 32px; padding: 0 14px; transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover); flex-shrink: 0;
  }
  .clear-btn:hover { background: color-mix(in srgb, var(--danger) 16%, transparent); border-color: color-mix(in srgb, var(--danger) 62%, transparent); }
  .clear-btn:disabled { opacity: .5; cursor: default; }

  .restore-all-btn {
    background: color-mix(in srgb, var(--text) 7%, transparent); border: 1px solid color-mix(in srgb, var(--text) 24%, transparent); border-radius: 999px;
    cursor: pointer; font-size: var(--fs-s); font-weight: 600; color: var(--text);
    height: 32px; padding: 0 14px; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover); flex-shrink: 0;
  }
  .restore-all-btn:hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }
  .restore-all-btn:disabled { opacity: .5; cursor: default; }

  .close-btn {
    background: none; border: none; cursor: pointer; font-size: var(--fs-m);
    color: var(--faint); padding: 4px 6px; border-radius: var(--r-s);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .close-btn:hover { background: var(--hover); color: var(--text); }

  .item-list { flex: 1; overflow-y: auto; padding: 12px 24px 24px; }
  .empty { color: var(--faint); font-size: var(--fs-m); padding: 12px 0; line-height: 1.5; }

  /* One glass panel of lined rows, as in Archived projects. */
  .item-rows { display: flex; flex-direction: column; background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l); box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow); padding: 0 8px 0 14px; }
  .item-row { display: flex; align-items: center; gap: 10px; min-height: 56px; padding: 8px 0; }
  .item-row + .item-row { border-top: 1px solid var(--line); }

  .item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  /* Wrap, never truncate — the app-wide convention for task titles. */
  .item-title {
    font-size: var(--fs-m); font-weight: 500; color: var(--muted);
    overflow-wrap: break-word;
  }
  .item-proj { font-size: var(--fs-xs); color: var(--faint); }

  .item-time {
    font-size: var(--fs-xs); color: var(--faint);
    white-space: nowrap; flex-shrink: 0;
  }

  /* A row's buttons take the time's place on hover or keyboard focus;
     touch screens, which have no hover, show both, the buttons a shade fainter. */
  .item-row { position: relative; }
  /* As wide as the buttons, so they never cover a long title. */
  .item-time { min-width: 118px; text-align: right; transition: opacity var(--dur-hover) var(--ease-hover); }
  .item-actions {
    position: absolute; right: 0; top: 50%; transform: translateY(-50%);
    display: flex; align-items: center; gap: 6px; opacity: 0; pointer-events: none;
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .item-row:hover .item-actions, .item-row:focus-within .item-actions { opacity: 1; pointer-events: auto; }
  .item-row:hover .item-time, .item-row:focus-within .item-time { opacity: 0; }
  @media (hover: none) {
    .item-actions { position: static; transform: none; opacity: .75; pointer-events: auto; }
    .item-time { min-width: 0; }
  }
  .restore-btn {
    flex-shrink: 0; background: none; border: 1px solid var(--glass-edge); cursor: pointer;
    color: var(--text); font-size: var(--fs-s); font-weight: 600; height: 28px; padding: 0 12px;
    border-radius: 999px; transition: border-color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .restore-btn:hover { border-color: var(--glass-edge-hover); }
  .forever-btn {
    flex-shrink: 0; display: flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; background: none; border: none; cursor: pointer;
    color: var(--faint); padding: 0; border-radius: 999px;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .forever-btn:hover { background: color-mix(in srgb, var(--danger) 12%, transparent); color: color-mix(in srgb, var(--danger) 82%, var(--text)); }
</style>
