<script lang="ts">
  import { watch } from '../watch.svelte';
  import { activeProjectId, activeSpaceId, projects, spaces, projectTasks, showError } from '../store';
  import { getTaskIdsBlocked, getTaskIdsWithRelatedLinks, getTagColorOverrides, getCustomFieldDefs, getProjectNote, subscribe } from '../db';
  import type { CustomFieldDef, TaskDoc } from '../types';
  import { PRIORITY_LABEL } from '../constants';
  import { actions, addContext, memo } from './nav';
  import { onMount, onDestroy, tick } from 'svelte';
  import { I } from './icons';
  import { sideways } from './sideways';
  import { shortDate } from './format';
  import { applyFilter, activeCount, EMPTY, type Filter, type Sort } from './project/filter';
  import { isList, setView } from './project/actions';
  import TopBar from './TopBar.svelte';
  import Board from './project/Board.svelte';
  import ListPane from './project/ListPane.svelte';
  import FilterSheet from './project/FilterSheet.svelte';
  import CardMenuSheet from './project/CardMenuSheet.svelte';
  import ProjectMenuSheet from './project/ProjectMenuSheet.svelte';

  interface Props {
    id: string;
  }

  let { id }: Props = $props();

  let project = $derived($projects.find(p => p._id === id) ?? null);
  let space = $derived(project ? $spaces.find(s => s._id === project!.space_id) : undefined);

  // $projectTasks follows the store's active project, so the screen on top
  // claims it (including when a lower project screen is uncovered).
  watch(() => [project, $activeProjectId, id], () => { if (project && $activeProjectId !== id) { activeSpaceId.set(project.space_id); activeProjectId.set(id); } });
  let mine = $derived($activeProjectId === id ? $projectTasks : []);
  // Set by the toggle; until then the device's kept choice.
  let listView = $state<boolean | null>(null);
  let list = $derived(!!project && (listView ?? isList(project)));
  function pickView(v: boolean) { if (project && v !== list) listView = setView(project, v); }
  let open = $derived(mine.filter(t => t.column_id !== project?.columns.at(-1)?.id).length);

  // Kept on the stack entry, so coming back finds the same status, filter,
  // sort and search.
  const m = memo<{ ci: number; filter: Filter; sort: Sort }>({ ci: 0, filter: { ...EMPTY }, sort: 'Status' });
  let filter = $state<Filter>(m.filter), ci = $state(m.ci), sort = $state<Sort>(m.sort);
  watch(() => filter, () => { m.filter = filter; });
  watch(() => ci, () => { m.ci = ci; });
  watch(() => sort, () => { m.sort = sort; });
  let shown = $derived(applyFilter(mine, filter, project?.columns));
  // A new filter that leaves the status on show empty moves the board to the
  // first status with a match.
  function applyNew(f: Filter) {
    filter = f;
    if (list || !project) return;
    const hits = applyFilter(mine, f, project?.columns);
    if (!hits.length || hits.some(t => t.column_id === project!.columns[ci]?.id)) return;
    const i = project.columns.findIndex(c => hits.some(t => t.column_id === c.id));
    if (i >= 0) ci = i;
  }
  // Open while there is text, so a search kept from before is never out of sight.
  let searching = $state.raw(!!m.filter.search);
  // A closing sheet hands focus back to its button first.
  async function openSearch() { await tick(); searching = true; }
  function closeSearch() { searching = false; filter = { ...filter, search: '' }; }
  let pane = $state<ListPane>();
  let nFilters = $derived(activeCount(filter));
  // The + button adds to the status on show (the first one in List).
  // Never the last status: a task added there would be born finished, so +
  // on the Done pane adds to the default (first) status instead.
  watch(() => [project, id, list, $sideways, ci], () => { if (project) addContext.set({ projectId: id, columnId: list || $sideways || (ci === project.columns.length - 1 && project.columns.length > 1) ? null : project.columns[ci]?.id ?? null }); });
  onDestroy(() => addContext.set(null));

  // Card decorations, refreshed on any change: links and blockers can be
  // edited from another project. A failed refresh keeps the last value.
  let blockedIds = $state.raw(new Set<string>()), relatedIds = $state(new Set<string>());
  let tagColors = $state.raw<Record<string, string>>({});
  let customFields = $state.raw<CustomFieldDef[]>([]);
  let hasNote = $state(false);
  function loadDecor() {
    getProjectNote(id).then(v => (hasNote = !!v.trim())).catch(() => {});
    getTaskIdsBlocked().then(v => (blockedIds = v)).catch(() => {});
    getTaskIdsWithRelatedLinks().then(v => (relatedIds = v)).catch(() => {});
    getTagColorOverrides().then(v => (tagColors = v)).catch(() => {});
  }
  onMount(() => {
    loadDecor();
    getCustomFieldDefs().then(v => (customFields = v)).catch(() => showError('Could not load fields. Please try again.'));
    return subscribe(loadDecor);
  });

  // Each sheet sits behind a {#key} bumped on every open (Sheet.svelte rule).
  let sheet = $state.raw<'filter' | 'more' | 'card' | null>(null);
  let session = $state(0);
  let menuTask = $state.raw<TaskDoc | null>(null);
  function openSheet(k: 'filter' | 'more' | 'card', t: TaskDoc | null = null) { menuTask = t; session++; sheet = k; }

  const colName = (cid: string) => project?.columns.find(c => c.id === cid)?.name ?? '';
  const fieldOf = (fid: string) => customFields.find(f => f.id === fid);
  let chips = $derived([
    // List shows its search in its own field.
    ...(filter.search && !list ? [`“${filter.search}”`] : []),
    ...(filter.col && colName(filter.col) ? [colName(filter.col)] : []),
    ...(filter.prio ? [PRIORITY_LABEL[filter.prio]] : []),
    ...(filter.tag ? [`#${filter.tag}`] : []),
    ...filter.fields.filter(f => f.fieldId && f.value).map(f => `${fieldOf(f.fieldId)?.name ?? ''}: ${fieldOf(f.fieldId)?.type === 'date' ? shortDate(f.value) : f.value}`),
  ]);
</script>

{#if project}
  <div class="scr" class:list>
    <TopBar panel wrap title={project.name} sub="{space?.name ?? ''} · {open} open{project.pinned ? ' · pinned' : ''}">
      <span class="vs" role="group" aria-label="View">
        <button class:on={!list} aria-pressed={!list} aria-label="Board" onclick={() => pickView(false)}>{@html I.board}</button>
        <button class:on={list} aria-pressed={list} aria-label="List" onclick={() => pickView(true)}>{@html I.list}</button>
      </span>
      <button class="ib" class:on={nFilters > 0} onclick={() => openSheet('more')} aria-label="More">{@html I.more}</button>
    </TopBar>

    {#if chips.length}
      <div class="fbar">
        {#each chips as c}<span class="p-pill">{c}</span>{/each}
        <button class="p-tbtn" onclick={() => (filter = { ...EMPTY, search: list ? filter.search : '' })}>Clear</button>
      </div>
    {/if}

    {#if list}
      <ListPane bind:this={pane} {project} tasks={shown} {searching} oncloseSearch={closeSearch} bind:search={filter.search} bind:sort filtered={nFilters > 0 || !!filter.search} onopen={(v) => actions.openTask(v)} />
    {:else}
      <Board {project} tasks={shown} filtered={nFilters > 0 || !!filter.search} bind:ci {blockedIds} {relatedIds} {tagColors}
        onopen={(v) => actions.openTask(v)} onmenu={(v) => openSheet('card', v)} />
    {/if}
  </div>

  {#key session}
    {#if sheet === 'filter'}
      <FilterSheet {project} tasks={mine} {filter} {list} {customFields} onapply={(v) => applyNew(v)} onclose={() => (sheet = null)} />
    {:else if sheet === 'more'}
      <ProjectMenuSheet {project} {hasNote} tasks={mine} {list} {sort} {nFilters} onclose={() => (sheet = null)}
        onfilter={() => openSheet('filter')} onsort={() => pane?.openSort()} onselect={() => pane?.startSelecting()} onsearch={openSearch} />
    {:else if sheet === 'card' && menuTask}
      <CardMenuSheet task={menuTask} {project} tasks={mine} {shown} onclose={() => (sheet = null)} />
    {/if}
  {/key}
{:else}
  <div class="scr"><TopBar title="Project" /><p class="p-empty">This project no longer exists.</p></div>
{/if}

<style>
  /* Not positioned: the list's bulk bar anchors to the screen, not this scroller. */
  .scr { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 0 16px calc(var(--menu-end) + 72px); scroll-padding: calc(var(--p-bar) + 8px) 0 calc(var(--menu-end) + 8px); scrollbar-width: none; }
  .scr::-webkit-scrollbar { display: none; }
  @media (orientation: landscape) and (max-height: 500px) {
    .scr { --p-edge: var(--side); padding-inline: var(--side); padding-bottom: calc(var(--menu-end) + 12px); }
    .scr.list { padding-inline: max(var(--side), calc((100% - var(--p-col)) / 2)); }
  }
  .fbar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin: 0 0 12px; }
  .fbar .p-pill { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent-ink); }
  /* Beside More, not under it: each half's tap area is the bar's full height
     and stops short of More, so a tap can't land on the wrong one. */
  .vs { display: flex; flex-shrink: 0; align-self: center; margin-right: 6px; padding: 2px; border-radius: 999px; background: var(--rail-bg); }
  .vs button { position: relative; width: 34px; height: 26px; padding: 0; border: 0; border-radius: 999px; background: none; color: var(--faint); display: flex; align-items: center; justify-content: center; cursor: pointer; transition: background var(--dur-small) var(--ease-standard), color var(--dur-small) var(--ease-standard); }
  .vs button::before { content: ''; position: absolute; top: -10px; bottom: -10px; left: -8px; right: 0; }
  .vs button + button::before { left: 0; right: -4px; }
  .vs button.on { background: var(--pick-fill); color: var(--pick-ink); box-shadow: none; }
  .vs :global(svg.i) { width: 14px; height: 14px; }
</style>
