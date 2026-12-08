<script lang="ts">
  import Empty from '../Empty.svelte';
  // History as a phone page: every logged change,
  // grouped by local day, newest first.
  import { onMount } from 'svelte';
  import { getRecentLogs, getTaskById, clearLogs, subscribe, type LogDoc } from '../../db';
  import { showError } from '../../store';
  import { describeLog, fmt, entityLabel } from '../../logFormat';
  import { confirmAction } from '../../confirm';
  import { fmtDay, localDateStr } from '../../utils';
  import TopBar from '../TopBar.svelte';
  import { actions } from '../nav';

  // A growing limit on getRecentLogs(), not a date-range query.
  const PAGE_SIZE = 150;
  let limit = PAGE_SIZE;
  let logs = $state.raw<LogDoc[]>([]);
  let loading = $state(false);
  let loaded = $state(false);
  let hasMore = $state(false);

  // subscribe() fires on every write app-wide: a change that lands mid-load
  // queues one follow-up load instead of starting another or being lost.
  let again = false;
  async function load() {
    if (loading) { again = true; return; }
    loading = true;
    try {
      const fetched = await getRecentLogs(limit);
      hasMore = fetched.length === limit;
      logs = fetched;
      loaded = true;
    } catch {
      showError('Could not load history. Please try again.');
    } finally {
      loading = false;
    }
    if (again) { again = false; await load(); }
  }
  function loadMore() { limit += PAGE_SIZE; load(); }
  onMount(() => {
    load();
    return subscribe(() => load());
  });

  // Local calendar day: ts is stored in UTC, so slicing the ISO string would
  // put late-evening changes under tomorrow west of UTC.
  const dayKey = localDateStr;
  const todayKey = dayKey(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yesterdayKey = dayKey(y);
  function dayLabel(key: string): string {
    if (key === todayKey) return 'Today';
    if (key === yesterdayKey) return 'Yesterday';
    const [yy, m, d] = key.split('-').map(Number);
    return fmtDay(new Date(yy, m - 1, d), { weekday: true });
  }

  // The device chip only tells devices apart, so it shows once there are two.
  let multiDevice = $derived(new Set(logs.map(l => l.source ?? 'Unknown device')).size > 1);

  let groups = $derived((() => {
    const map = new Map<string, LogDoc[]>();
    for (const log of logs) {
      const key = dayKey(new Date(log.ts));
      (map.get(key) ?? map.set(key, []).get(key)!).push(log);
    }
    return [...map].map(([key, entries]) => ({ key, label: dayLabel(key), entries }));
  })());

  // Short for the two commonest entries, so they fit one line; the rest read
  // as on the desktop.
  function line(log: LogDoc): string {
    if (entityLabel(log) === 'task' && log.task_title) {
      if (log.action === 'create') return `Created "${log.task_title}"`;
      if (log.action === 'delete' && log.field !== 'purged') return `Deleted "${log.task_title}"`;
    }
    return describeLog(log);
  }

  async function open(log: LogDoc) {
    try {
      const task = await getTaskById(log.ref);
      if (!task) { showError('This task no longer exists.'); return; }
      actions.openTask(task);
    } catch {
      showError('Could not open this task right now.');
    }
  }

  // Confirmed: this erases the only record of what a task looked like before
  // an unwanted edit.
  async function clearAll() {
    if (!(await confirmAction('Clear the entire history? This erases the record of every change ever made, and cannot be undone. Your tasks stay.', { danger: true, confirmLabel: 'Clear all' }))) return;
    try {
      await clearLogs();
      logs = [];
      hasMore = false;
    } catch {
      showError('Could not clear history. Please try again.');
    }
  }
</script>

<TopBar title="History" sub="Every change, newest first">
  {#if logs.length}<button class="p-tbtn danger" onclick={clearAll}>Clear all</button>{/if}
</TopBar>

{#if loaded && groups.length === 0}
  <Empty title="Nothing logged yet" text="Every change will show here." />
{:else if groups.length}
  {#each groups as g (g.key)}
    <div class="p-sec" role="heading" aria-level="2">{g.label}</div>
    <div class="p-group">
      {#each g.entries as log (log._id)}
        {@const isTask = entityLabel(log) === 'task'}
        {@const sub = log.project_name && entityLabel(log) !== 'project' ? log.project_name : ''}
        {#if isTask}
          <button class="p-row entry" onclick={() => open(log)}>
            <span class="p-k"><span class="desc">{line(log)}</span>{#if sub || multiDevice}<span class="p-sub">{sub}{#if multiDevice}{sub ? ' · ' : ''}<span class="src">{log.source ?? 'Unknown device'}</span>{/if}</span>{/if}</span>
            <span class="p-v">{fmt(log.ts).split(' · ')[1] ?? ''}</span>
          </button>
        {:else}
          <div class="p-row entry static">
            <span class="p-k"><span class="desc">{line(log)}</span>{#if sub || multiDevice}<span class="p-sub">{sub}{#if multiDevice}{sub ? ' · ' : ''}<span class="src">{log.source ?? 'Unknown device'}</span>{/if}</span>{/if}</span>
            <span class="p-v">{fmt(log.ts).split(' · ')[1] ?? ''}</span>
          </div>
        {/if}
      {/each}
    </div>
  {/each}
  {#if hasMore}
    <button class="p-tbtn more" onclick={loadMore} disabled={loading}>Load more</button>
  {/if}
{/if}

<style>
  .p-row.entry .p-k > .desc { white-space: normal; overflow-wrap: anywhere; font-size: var(--p-fs-m); }
  .p-row.entry { align-items: flex-start; padding-block: 9px; min-height: 48px; }
  .entry .p-v { font-size: 13.5px; padding-top: 2px; }
  .static { cursor: default; }
  .p-row.static:active { background: none; }
  .src { font-size: 11px; font-weight: 700; background: var(--col-bg); border-radius: 6px; padding: 1px 6px; white-space: nowrap; }
  .more { display: block; margin: 0 auto; min-height: 44px; }
</style>
