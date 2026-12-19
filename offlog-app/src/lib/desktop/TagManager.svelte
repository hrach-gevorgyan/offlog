<script lang="ts">
  import { ICON } from '../shared/iconPaths';
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { panelIn, panelOut, panelScrimIn, panelScrimOut, exitMs } from '../motion';
  import { getTagCounts, renameTag, deleteTagEverywhere, getTagColorOverrides, setTagColor, subscribe } from '../db';
  import { reloadTasks, showError } from '../store';
  import { confirmAction } from '../confirm';
  import { offerUndo } from '../undoToast';
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { trapFocus } from '../focusTrap';
  import { TAG_PALETTE, resolveTagColor, soften } from '../tagColors';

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
    setTimeout(() => onclose?.(), exitMs.panel(420));
  });

  let items = $state.raw<{ tag: string; count: number }[]>([]);
  let editingTag = $state<string | null>(null);
  let editingName = $state('');
  let overrides = $state.raw<Record<string, string>>({});
  let openPicker = $state<string | null>(null);

  async function load() {
    items = await getTagCounts();
    overrides = await getTagColorOverrides();
  }

  onMount(() => {
    load();
    const unsub = subscribe(() => load());
    return unsub;
  });

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(requestClose)) return;
    if (openPicker) openPicker = null; else if (editingTag) editingTag = null; else requestClose();
  }

  async function pickColor(tag: string, color: string | null) {
    openPicker = null;
    try {
      await setTagColor(tag, color);
      await load();
    } catch {
      showError('Could not update tag color. Please try again.');
    }
  }

  function startEdit(tag: string) { editingTag = tag; editingName = tag; }

  async function saveEdit(tag: string) {
    if (editingTag !== tag) return; // Escape: the blur that follows must not save
    const next = editingName.trim().toLowerCase().replace(/\s+/g, '-');
    editingTag = null;
    if (!next || next === tag) return;
    // Renaming onto an existing tag merges the two (renameTag's own
    // behavior) -- that's a wider-blast-radius action than plain delete,
    // so it needs at least as much confirmation, not less.
    const target = items.find(i => i.tag === next);
    const count = items.find(i => i.tag === tag)?.count ?? 0;
    if (target && !(await confirmAction(`Merge "${tag}" into "${next}"? ${count === 1 ? 'The 1 task' : `All ${count} tasks`} tagged "${tag}" will be retagged "${next}" instead.`, { danger: true, confirmLabel: 'Merge' }))) return;
    try {
      await renameTag(tag, next);
      await reloadTasks();
      await load();
    } catch {
      showError('Could not rename tag. Please try again.');
      return;
    }
    // A merge can't be told apart again; it asked first.
    if (!target) offerUndo(`tag:${next}`, `Renamed to #${next}`, async () => { await renameTag(next, tag); await reloadTasks(); await load(); }, true);
  }

  async function remove(tag: string, count: number) {
    if (!(await confirmAction(`Remove tag "${tag}" from ${count} task${count === 1 ? '' : 's'}? This can't be undone.`, { danger: true, confirmLabel: 'Remove' }))) return;
    try {
      await deleteTagEverywhere(tag);
      await reloadTasks();
      await load();
    } catch {
      showError('Could not delete tag. Please try again.');
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown}/>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
{#if __introReady}
<div class="scrim" onclick={(e) => { if (e.target === e.currentTarget) requestClose(); }} in:fade={panelScrimIn(420)} out:fade={panelScrimOut(420)}></div>

<div class="panel" role="dialog" aria-modal="true" aria-label="Tags" use:trapFocus in:fly={panelIn(420)} out:fly={panelOut(420)}>
  <div class="panel-head">
    <span class="panel-title">Tags</span>
    <button class="close-btn" onclick={() => requestClose()} aria-label="Close">✕</button>
  </div>

  <div class="tg-sub">Rename a tag to match another to merge them.</div>

  <div class="item-list">
    <div class="group">
      {#if items.length === 0}
        <div class="empty">No tags yet. Tags are added per-task from the task editor.</div>
      {:else}
        {#each items as { tag, count } (tag)}
          <div class="row">
            <button
              class="color-dot"
              style="background:{soften(resolveTagColor(tag, overrides))}"
              title="Change color for tag {tag}"
              aria-label="Change color for tag {tag}"
              onclick={() => openPicker = openPicker === tag ? null : tag}
            ></button>
            {#if editingTag === tag}
              <!-- svelte-ignore a11y_autofocus -->
              <input
                class="name-input"
                autofocus
                bind:value={editingName}
                onkeydown={(e) => { if (e.key === 'Enter') saveEdit(tag); if (e.key === 'Escape') { e.preventDefault(); editingTag = null; } }}
                onblur={() => saveEdit(tag)}
              />
            {:else}
              <button class="name-btn" onclick={() => startEdit(tag)}>{tag}</button>
            {/if}
            <span class="count">{count}</span>
            <button class="delete-btn" onclick={() => remove(tag, count)} title="Delete tag" aria-label="Delete tag {tag}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.trash}</svg></button>
          </div>
          {#if openPicker === tag}
            <div class="swatch-row">
              {#each TAG_PALETTE as c}
                <button
                  class="swatch"
                  class:swatch-active={overrides[tag] === c}
                  style="background:{soften(c)}"
                  title={c}
                  aria-label="Set tag {tag} color to {c}"
                  onclick={() => pickColor(tag, c)}
                ></button>
              {/each}
              <button class="swatch-auto" onclick={() => pickColor(tag, null)} title="Use automatic color" aria-label="Use automatic color for tag {tag}">Auto</button>
            </div>
          {/if}
        {/each}
      {/if}
    </div>
  </div>
</div>
{/if}

<style>
  /* .scrim is defined globally in app.css */

  .panel {
    position: fixed; top: var(--chrome-top); right: 0; bottom: 0; width: min(420px, 100vw);
    background: var(--bg); border-left: 1px solid var(--glass-edge);
    box-shadow: var(--elev-3-side); z-index: 402;
    display: flex; flex-direction: column;
    padding-top: env(safe-area-inset-top, 0px);
  }

  .panel-head {
    display: flex; align-items: center; gap: 8px;
    padding: 20px 24px 4px; flex-shrink: 0;
  }
  .panel-title { font-size: var(--fs-xl); font-weight: 700; flex: 1; letter-spacing: -.015em; }

  .tg-sub {
    padding: 0 24px 16px; font-size: var(--fs-s); color: var(--faint);
    flex-shrink: 0;
  }

  .close-btn {
    background: none; border: none; cursor: pointer; font-size: var(--fs-m);
    color: var(--faint); padding: 4px 6px; border-radius: var(--r-s);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .close-btn:hover { background: var(--hover); color: var(--text); }

  .item-list { flex: 1; overflow-y: auto; padding: 12px 24px 24px; }
  /* One white card of rows, like Settings; an inset line between rows. */
  /* One glass panel of lined rows, as in Archived projects. */
  .group { background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l); box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow); padding: 0 8px 0 14px; }
  .group > .row + .row { border-top: 1px solid var(--line); }
  .empty { color: var(--faint); font-size: var(--fs-m); padding: 12px 0; line-height: 1.5; }

  .row {
    display: flex; align-items: center; gap: 10px;
    min-height: 48px; padding: 6px 0;
  }

  .name-btn {
    flex: 1; text-align: left; background: none; border: none; cursor: pointer;
    font-size: var(--fs-m); color: var(--text); padding: .3rem .4rem; border-radius: var(--r-s);
    transition: background var(--dur-hover) var(--ease-hover);
  }
  .name-btn:hover { background: var(--hover); }

  .name-input {
    flex: 1; font-size: var(--fs-m); height: 32px; padding: 0 12px; border-radius: 999px;
    border: 1px solid var(--glass-edge-hover); background: none; color: var(--text); box-shadow: var(--sel-ring);
  }

  .count {
    font-size: var(--fs-s); color: var(--faint); flex-shrink: 0; font-variant-numeric: tabular-nums;
  }

  .delete-btn {
    display: flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; background: none; border: none; cursor: pointer;
    color: var(--faint); padding: 0; border-radius: 999px;
    flex-shrink: 0; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .delete-btn:hover { background: color-mix(in srgb, var(--danger) 12%, transparent); color: color-mix(in srgb, var(--danger) 82%, var(--text)); }

  .color-dot {
    width: 14px; height: 14px; border-radius: 50%; flex-shrink: 0;
    border: 1.5px solid var(--border-strong); cursor: pointer; padding: 0;
    transition: transform var(--dur-hover) var(--ease-hover);
  }
  .color-dot:hover { transform: scale(1.15); }

  /* wrap, not nowrap: TAG_PALETTE grew past what one row fits without
     crowding -- two tidy rows read better than 13 dots jammed edge to
     edge with no breathing room. */
  .swatch-row {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px 7px;
    padding: 4px 24px 14px 24px;
  }
  .swatch {
    width: 18px; height: 18px; border-radius: 50%; flex-shrink: 0;
    border: 1.5px solid transparent; cursor: pointer; padding: 0;
    transition: transform var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .swatch:hover { transform: scale(1.15); }
  .swatch-active { border-color: var(--text); }
  .swatch-auto {
    margin-left: 4px; background: none; border: 1px solid var(--border-strong);
    color: var(--faint); font-family: var(--mono); font-size: var(--fs-2xs);
    padding: 2px 8px; border-radius: var(--r-s); cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .swatch-auto:hover { background: var(--hover); color: var(--text); }
</style>
