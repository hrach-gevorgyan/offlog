<script lang="ts">
  import { untrack } from 'svelte';
  import { getLogsForTask } from '../db';
  import { timeAgo, fmtFullTimestamp, ACTION_COLOR } from '../utils';
  import { describeField, visibleDiffs } from '../logFormat';
  import type { LogEntry } from '../logFormat';

  interface Props {
    taskId: string;
  }

  let { taskId }: Props = $props();

  let history = $state.raw<Awaited<ReturnType<typeof getLogsForTask>>>([]);
  let loaded = $state(false), failed = $state(false);
  getLogsForTask(untrack(() => taskId)).then(h => { history = h; }, () => { failed = true; }).finally(() => { loaded = true; });

  const ACTION_LABEL: Record<string, string> = { create: 'Created', update: 'Edited', move: 'Moved', delete: 'Deleted' };

  // describeField/visibleDiffs come from logFormat.ts, the single source
  // this panel and TimeTravelView share — never re-implement them here, or
  // the two views disagree about what counts as a real change. describeLog()
  // below stays local: its create/move/delete phrasing is deliberately
  // task-scoped, with no entity-type context.
  const MAX_CLAUSES = 3;

  function describeLog(log: LogEntry): string {
    if (log.action === 'create') return 'Task created';
    if (log.action === 'delete') return 'Task deleted';
    if (log.action === 'move') return `Moved from "${log.from}" to "${log.to}"`;
    if (log.diffs) {
      const clauses = visibleDiffs(log.diffs)
        .map(([f, d]) => describeField(f, d.from, d.to));
      if (clauses.length === 0) return 'Details updated';
      if (clauses.length > MAX_CLAUSES) {
        return clauses.slice(0, MAX_CLAUSES).join('; ') + `; +${clauses.length - MAX_CLAUSES} more change${clauses.length - MAX_CLAUSES === 1 ? '' : 's'}`;
      }
      return clauses.join('; ');
    }
    if (log.field === 'deleted') return 'Restored from the Recycle bin';
    return log.field ? describeField(log.field, log.from, log.to) : 'Task updated';
  }

</script>

<div class="history">
  {#if !loaded}
    <div class="history-empty"><span class="spinner"></span>Loading…</div>
  {:else if failed}
    <div class="history-empty" role="alert">Could not load the task's history. Please try again.</div>
  {:else if history.length === 0}
    <div class="history-empty">No history recorded.</div>
  {:else}
    {#each history as log (log._id)}
      <div class="history-row">
        <span class="h-pill" style="background:color-mix(in srgb, {ACTION_COLOR[log.action]} 13%, transparent); color:{ACTION_COLOR[log.action]}">{ACTION_LABEL[log.action] ?? log.action}</span>
        <span class="h-desc">{describeLog(log)}</span>
        <span class="h-time-group">
          {#if log.source}<span class="h-source">{log.source}</span>{/if}
          <span class="h-time" title={fmtFullTimestamp(log.ts)}>{timeAgo(log.ts)}</span>
        </span>
      </div>
    {/each}
  {/if}
</div>

<style>
  .history {
    border: 1px solid var(--border); border-radius: var(--radius-sm);
    overflow: hidden; font-size: var(--fs-s);
  }
  .history-empty { display: flex; align-items: center; gap: 8px; padding: 10px 12px; color: var(--faint); }
  .history-row {
    display: flex; align-items: flex-start; gap: 8px;
    padding: 7px 10px;
  }
  .h-pill {
    font-family: var(--mono); font-size: var(--fs-2xs); font-weight: 600;
    text-transform: uppercase; letter-spacing: .04em;
    padding: 1px 6px; border-radius: 4px; flex-shrink: 0; margin-top: 1px;
  }
  .h-desc { flex: 1; color: var(--text); line-height: 1.4; }
  .h-time-group { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; flex-shrink: 0; }
  .h-source {
    font-size: var(--fs-2xs); color: var(--faint); font-weight: 600;
    text-transform: uppercase; letter-spacing: .03em; white-space: nowrap;
  }
  .h-time { font-family: var(--mono); font-size: var(--fs-2xs); color: var(--faint); white-space: nowrap; }
</style>
