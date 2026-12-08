<script lang="ts">
  import { ICON } from '../shared/iconPaths';
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { panelIn, panelOut, panelScrimIn, panelScrimOut, exitMs } from '../motion';
  import { getRecentLogs, getTaskById, clearLogs, subscribe } from '../db';
  import { projects, showError } from '../store';
  import { describeLog, fmt, entityLabel, ACTION_LABEL } from '../logFormat';
  // Fixed icons per action (internal constants, never user text).
  const ACTION_ICON: Record<string, string> = {
    create: `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICON.plus}</svg>`,
    update: `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICON.pen}</svg>`,
    move: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    delete: `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICON.trash}</svg>`,
  };
  import { fmtDay, localDateStr } from '../utils';
  import { getDeviceName } from '../../config';
  // This PC's own changes show only a time; another device's name is kept.
  const thisDevice = getDeviceName();
  // The first quoted part of a description is the task's name: it gets
  // weight so names can be scanned; the text itself is unchanged.
  function nameParts(desc: string): [string, string, string] | null {
    const a = desc.indexOf('"');
    const b = a < 0 ? -1 : desc.indexOf('"', a + 1);
    return b < 0 ? null : [desc.slice(0, a + 1), desc.slice(a + 1, b), desc.slice(b)];
  }
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { confirmAction } from '../confirm';
  import { trapFocus } from '../focusTrap';
  import CardDetail from './CardDetail.svelte';
  import type { TaskDoc, ProjectDoc } from '../types';
  import type { LogDoc } from '../db';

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

  // The single surface over `log:` docs: day-grouped and paginated, with
  // per-row detail (project badge, source pill, Clear all) and
  // click-to-open on task entries.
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

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented && isTopLayer(requestClose)) requestClose();
  }

  // Pagination is a growing limit on getRecentLogs(), not a date-range
  // query — adequate at single-user scale and adds no new query surface.
  const PAGE_SIZE = 150;
  let limit = PAGE_SIZE;
  let logs = $state.raw<LogDoc[]>([]);
  let loading = $state(true);
  let hasMore = $state(true);
  let bodyEl = $state<HTMLDivElement>()!;

  // subscribe() is db.ts's single global change feed: it fires on *every*
  // doc write app-wide, not just log: docs, so this reruns constantly while
  // the panel stays open. Scroll position must be preserved across the
  // full-array replace (otherwise an unrelated edit snaps a scrolled reader
  // to the top), and overlapping reloads are coalesced: a call that arrives
  // mid-load reruns once afterwards, or a Load more / change in that window
  // would never show.
  let reloadPending = false;
  async function load() {
    if (loading && logs.length > 0) { reloadPending = true; return; } // already loading, not the initial mount
    loading = true;
    const scrollTop = bodyEl?.scrollTop ?? 0;
    try {
      const fetched = await getRecentLogs(limit);
      hasMore = fetched.length === limit; // exactly the cap -> there may be more
      logs = fetched;
      if (bodyEl) requestAnimationFrame(() => { bodyEl.scrollTop = scrollTop; });
    } catch {
      showError('Could not load history. Please try again.');
    } finally {
      loading = false;
    }
    if (reloadPending) { reloadPending = false; load(); }
  }

  function loadMore() { limit += PAGE_SIZE; load(); }

  onMount(() => {
    load();
    return subscribe(() => load());
  });

  // Local calendar date, not a raw ISO slice: ts is stored UTC (db.ts's
  // now()), so slicing the string groups late-evening entries into
  // "tomorrow" for anyone west of UTC.
  const dayKey = (ts: string) => localDateStr(new Date(ts));

  const todayKey = dayKey(new Date().toISOString());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayKey = dayKey(yesterdayDate.toISOString());

  function dayLabel(key: string): string {
    if (key === todayKey) return 'Today';
    if (key === yesterdayKey) return 'Yesterday';
    const [y, m, d] = key.split('-').map(Number);
    return fmtDay(new Date(y, m - 1, d), { weekday: true });
  }

  interface DayGroup { key: string; label: string; entries: LogDoc[]; counts: Record<string, number> }

  let groups = $derived((() => {
    const map = new Map<string, LogDoc[]>();
    for (const log of logs) {
      const key = dayKey(log.ts);
      (map.get(key) ?? map.set(key, []).get(key)!).push(log);
    }
    const out: DayGroup[] = [];
    for (const [key, entries] of map) {
      const counts: Record<string, number> = {};
      for (const e of entries) counts[e.action] = (counts[e.action] ?? 0) + 1;
      out.push({ key, label: dayLabel(key), entries, counts });
    }
    return out; // insertion order already matches getRecentLogs' descending order
  })());

  function summarize(counts: Record<string, number>): string {
    return (['create', 'update', 'move', 'delete'] as const)
      .filter(a => counts[a])
      .map(a => `${counts[a]} ${ACTION_LABEL[a].toLowerCase()}`)
      .join(' · ');
  }

  let detailTask = $state.raw<TaskDoc | null>(null);
  let detailProject = $state.raw<ProjectDoc | null>(null);
  // Folded into CardDetail's {#key} below: {#key detailTask._id} alone
  // doesn't change value on a fast close-then-reopen of the same task, so
  // Svelte reverses the outro instead of remounting and the component's
  // already-spent closeOnBack() handle leaves it stuck open.
  let detailOpenSession = $state(0);

  async function openEntry(log: LogDoc) {
    if (entityLabel(log) !== 'task') return; // only tasks have a card to open
    try {
      const task = await getTaskById(log.ref);
      if (!task) { showError('This task no longer exists.'); return; }
      const proj = $projects.find(p => p._id === task.project_id);
      if (!proj) { showError('Could not open this task right now.'); return; }
      detailOpenSession++;
      detailTask = task;
      detailProject = proj;
    } catch {
      showError('Could not open this task right now.');
    }
  }

  async function openRelatedTask(id: string) {
    try {
      const task = await getTaskById(id);
      if (!task) { showError('This task no longer exists.'); return; }
      const proj = $projects.find(p => p._id === task.project_id);
      if (!proj) { showError('Could not open this task right now.'); return; }
      detailOpenSession++;
      detailTask = task;
      detailProject = proj;
    } catch {
      showError('Could not open this task right now.');
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown}/>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="scrim" onclick={(e) => { if (e.target === e.currentTarget) requestClose(); }} in:fade={panelScrimIn(560)} out:fade={panelScrimOut(560)}></div>

{#if __introReady}<div class="panel" role="dialog" aria-modal="true" aria-label="History" use:trapFocus in:fly={panelIn(560)} out:fly={panelOut(560)}>
  <div class="panel-head">
    <span class="panel-title">History</span>
    {#if logs.length > 0}
      <!-- Confirmed like every other destructive action: this permanently
           erases the entire change history, the only record of what a task
           looked like before an unwanted edit or conflict resolution. -->
      <button class="clear-btn" onclick={async () => {
        if (!(await confirmAction('Clear the entire history? This erases the record of every change ever made, and cannot be undone.', { danger: true, confirmLabel: 'Clear all' }))) return;
        try { await clearLogs(); logs = []; } catch { showError('Could not clear history. Please try again.'); }
      }}>Clear all</button>
    {/if}
    <button class="close-btn" onclick={() => requestClose()} aria-label="Close">✕</button>
  </div>

  <div class="tt-body" bind:this={bodyEl}>
    {#if loading && logs.length === 0}
      <div class="empty"><span class="spinner"></span>Loading…</div>
    {:else if groups.length === 0}
      <div class="empty">Nothing logged yet. Once you create or edit a task, it'll show up here.</div>
    {:else}
      {#each groups as g (g.key)}
        <div class="day-group">
          <div class="day-head">
            <span class="day-label">{g.label}</span>
            <span class="day-summary">{summarize(g.counts)}</span>
          </div>
          <div class="entries-list" role="list" aria-label="{g.entries.length} change{g.entries.length === 1 ? '' : 's'} on {g.label}">
          {#each g.entries as log (log._id)}
            {@const clickable = entityLabel(log) === 'task'}
            {@const desc = describeLog(log)}
            {@const parts = nameParts(desc)}
            {#if clickable}
              <div role="listitem">
              <div
                class="entry clickable"
                role="button"
                tabindex="0"
                onclick={() => openEntry(log)}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEntry(log); } }}
              >
                <span class="action-ic {log.action}" title={ACTION_LABEL[log.action] ?? log.action} aria-hidden="true">{@html ACTION_ICON[log.action] ?? ACTION_ICON.update}</span>
                <span class="entry-desc">{#if parts}{parts[0]}<span class="entry-name">{parts[1]}</span>{parts[2]}{:else}{desc}{/if}</span>
                <span class="entry-meta">
                  {#if log.source !== thisDevice}<span class="entry-source">{log.source ?? 'Unknown device'}</span>{/if}
                  <span class="entry-time">{fmt(log.ts).split(' · ')[1]}</span>
                </span>
                {#if log.project_name && entityLabel(log) !== 'project'}
                  <span class="entry-project">{log.project_name}</span>
                {/if}
              </div>
              </div>
            {:else}
              <!-- role="listitem" matches entries-list's role="list" above;
                   never focusable since these entries have no click action. -->
              <div class="entry" role="listitem">
                <span class="action-ic {log.action}" title={ACTION_LABEL[log.action] ?? log.action} aria-hidden="true">{@html ACTION_ICON[log.action] ?? ACTION_ICON.update}</span>
                <span class="entry-desc">{#if parts}{parts[0]}<span class="entry-name">{parts[1]}</span>{parts[2]}{:else}{desc}{/if}</span>
                <span class="entry-meta">
                  {#if log.source !== thisDevice}<span class="entry-source">{log.source ?? 'Unknown device'}</span>{/if}
                  <span class="entry-time">{fmt(log.ts).split(' · ')[1]}</span>
                </span>
                <!-- Skipped for a project's own create/delete entry — its
                     name is already the description's subject. Its own grid
                     row, not an inline suffix, so it never wraps mid-
                     sentence depending on description length. -->
                {#if log.project_name && entityLabel(log) !== 'project'}
                  <span class="entry-project">{log.project_name}</span>
                {/if}
              </div>
            {/if}
          {/each}
          </div>
        </div>
      {/each}
      {#if hasMore}
        <button class="load-more-btn" onclick={loadMore} disabled={loading}>{loading ? 'Loading…' : 'Load more'}</button>
      {/if}
    {/if}
  </div>
</div>{/if}

{#if detailTask && detailProject}
  {#key detailTask._id + ':' + detailOpenSession}
    <CardDetail
      task={detailTask}
      project={detailProject}
      onclose={async () => { detailTask = null; detailProject = null; await load(); }}
      onopenRelated={(v) => openRelatedTask(v)}
    />
  {/key}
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
    padding: 20px 24px 12px; flex-shrink: 0;
  }
  .panel-title { font-size: var(--fs-xl); font-weight: 700; flex: 1; letter-spacing: -.015em; }

  /* The confirm box's delete pill: red-tinted, never solid. */
  .clear-btn {
    border: 1px solid color-mix(in srgb, var(--danger) 42%, transparent); border-radius: 999px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    cursor: pointer; font-size: var(--fs-s); font-weight: 600; color: var(--danger);
    height: 32px; padding: 0 14px; transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .clear-btn:hover { background: color-mix(in srgb, var(--danger) 16%, transparent); border-color: color-mix(in srgb, var(--danger) 62%, transparent); }

  .close-btn {
    background: none; border: none; cursor: pointer; font-size: var(--fs-m);
    color: var(--faint); padding: 4px 6px; border-radius: var(--r-s);
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .close-btn:hover { color: var(--text); background: var(--hover); }

  .tt-body { flex: 1; overflow-y: auto; padding: 0 20px 20px; }
  .empty { display: flex; align-items: center; justify-content: center; gap: 9px; padding: 3rem; text-align: center; color: var(--faint); font-size: var(--fs-m); }

  .day-group { margin-bottom: 16px; }
  /* Pinned while its day scrolls by; the page's own fill hides rows under it. */
  .day-head {
    display: flex; align-items: baseline; gap: 10px;
    padding: 8px 10px 6px; position: sticky; top: 0; z-index: 1; background: var(--bg);
  }
  .day-label { font-weight: 700; font-size: var(--fs-s); }
  .day-summary { font-size: var(--fs-xs); color: var(--faint); }
  /* Each day: one glass panel of lined entries, as in Archived projects. */
  .entries-list { background: var(--glass-solid); border: 1px solid var(--glass-edge); border-radius: var(--r-l); box-shadow: inset 0 1px 0 var(--glass-hi), var(--glass-shadow); padding: 4px 6px; }
  .entries-list > * + * { border-top: 1px solid var(--line); }
  .entries-list > .entry { border-radius: 0; }

  /* Grid, not flex: fixed columns pin every description to the same x
     position on every row.
     .entry-project is an optional second grid row in column 2 rather than
     an inline suffix, so it always lands in the same place instead of
     wrapping unpredictably with the description. */
  .entry {
    display: grid; grid-template-columns: 24px 1fr auto; column-gap: 12px;
    row-gap: 2px; align-items: start;
    padding: 9px 10px; border-radius: var(--r-m); font-size: var(--fs-s); line-height: 1.45;
  }
  /* Source pill and time share one flex group in the 3rd (auto-width)
     column rather than two fixed-width columns of their own, so they
     shrink as a unit and leave the description room on a narrow phone. */
  .entry-meta {
    grid-column: 3; display: flex; align-items: center; gap: 6px; margin-top: 2px;
  }
  .entry.clickable { cursor: pointer; }
  .entry.clickable:hover { background: var(--hover); }

  /* The sentence names the action; the icon only helps the eye scan. */
  .action-ic {
    width: 22px; height: 22px; display: flex; align-items: center; justify-content: center;
    color: var(--faint);
  }

  /* Wraps rather than truncating — this view exists to be read. */
  .entry-desc { grid-column: 2; min-width: 0; color: var(--muted); white-space: normal; word-break: break-word; }
  .entry-name { color: var(--text); font-weight: 600; }
  /* Own row directly under the description, column 2 only -- see the
     .entry comment above for why this isn't an inline suffix. */
  .entry-project {
    grid-column: 2; font-size: var(--fs-xs); color: var(--faint);
  }

  .entry-source { font-size: var(--fs-2xs); color: var(--faint); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 14rem; }

  /* nowrap, and the column must stay wide enough: a wrapped "09:53 AM"
     inflates the whole row's height (grid rows size to their tallest cell)
     and leaves a stray gap above the project-name row. */
  .entry-time { font-size: var(--fs-2xs); color: var(--faint); white-space: nowrap; }

  /* align-items: start (not baseline) on .entry sits these flush with the
     top of the row; nudge down to align with the description's cap-height
     instead of its line-height. Applied to .entry-meta rather than its two
     children so the offset lands once. */
  .action-ic { margin-top: -1px; }

  .load-more-btn {
    display: block; margin: 8px auto 0;
    height: 34px; padding: 0 18px; border-radius: 999px;
    border: 1px solid var(--glass-edge); background: none; color: var(--text);
    font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .load-more-btn:hover:not(:disabled) { border-color: var(--glass-edge-hover); }
  .load-more-btn:disabled { opacity: .6; cursor: default; }
</style>
