<script lang="ts">
  import { needsInput } from '../../shared/needsInput';
  let renameEl = $state<HTMLInputElement>();
  import { watch } from '../../watch.svelte';
  // The project's ⋯ menu. Mount behind a {#key} bumped per open (Sheet rule).
  // Navigation waits until the sheet has closed: the sheet's own history
  // entry must be gone before a screen is pushed or popped.
  import { onMount, untrack } from 'svelte';
  import type { ProjectDoc, TaskDoc } from '../../types';
  import { getArchivedTasksForProject, unarchiveTask, archiveProject, unarchiveProject, deleteProject } from '../../db';
  import { projectNameHint } from '../../shared/projectNameHint';
  import { activeProjectId, projects, spaces, reloadTasks, showError } from '../../store';
  import { soften } from '../../tagColors';
  import { I } from '../icons';
  import { push, popScreen, showToast } from '../nav';
  import { shortTitle } from '../../undoToast';
  import { patchProject, forgetView } from './actions';
  import Sheet from '../Sheet.svelte';
  import { Grows } from '../../shared/grows.svelte';

  interface Props {
    project: ProjectDoc;
    // The project's tasks on show; archived ones are loaded here.
    tasks?: TaskDoc[];
    hasNote?: boolean;
    // Sort, search and select belong to List.
    list?: boolean;
    sort?: string;
    nFilters?: number;
    onclose?: () => void;
    onfilter?: () => void;
    onsort?: () => void;
    onsearch?: () => void;
    onselect?: () => void;
  }

  let {
    project,
    tasks = [],
    hasNote = false,
    list = false,
    sort = '',
    nFilters = 0,
    onclose,
    onfilter,
    onsort,
    onsearch,
    onselect
  }: Props = $props();

  let sheet = $state<Sheet>()!;
  let view = $state<'main' | 'archived' | 'delete' | 'rename' | 'move'>('main');
  let after: (() => void) | null = null;
  let gone = false;
  let archived = $state.raw<TaskDoc[]>([]);
  let busy = $state(false);
  const long = new Grows();

  async function loadArchived() {
    try { archived = await getArchivedTasksForProject(project._id); }
    catch { showError('Could not load archived tasks. Please try again.'); }
  }
  onMount(loadArchived);

  // Android back during an await may already have closed the sheet; then
  // there is no history entry left to wait for.
  function then(fn: () => void) {
    if (gone) { fn(); return; }
    after = fn;
    sheet?.close();
  }
  function closed() { gone = true; onclose?.(); after?.(); }

  async function restore(t: TaskDoc) {
    try {
      await unarchiveTask(t._id);
      await reloadTasks();
      await loadArchived();
    } catch {
      showError('Could not restore this task. Please try again.');
    }
  }

  async function pin() {
    const { _id, pinned } = project;
    sheet?.close();
    const fail = 'Could not update this project. Please try again.';
    if (await patchProject(_id, { pinned: !pinned }, fail))
      showToast(pinned ? 'Project unpinned' : 'Project pinned', async () => { await patchProject(_id, { pinned: !!pinned }, fail); });
  }

  // The project leaves the store before the screen is popped, so it can't
  // claim activeProjectId back on its way out. Archive and delete leave at
  // once rather than through then(): the write's change feed can drop the
  // project, and with it this sheet, before the sheet's close completes,
  // and then closed() never runs. popScreen() closes the sheet in the same step.
  function leave(id: string) {
    activeProjectId.set('');
    projects.update(ps => ps.filter(p => p._id !== id));
    popScreen();
  }
  // Archiving can be undone, so it acts at once; deleting asks first.
  async function archive() {
    if (busy) return;
    busy = true;
    const { _id, name } = project;
    try {
      await archiveProject(_id);
    } catch {
      showError('Could not archive this project. Please try again.');
      busy = false;
      return;
    }
    leave(_id);
    showToast(`Archived project "${shortTitle(name)}"`, async () => {
      try { await unarchiveProject(_id); await reloadTasks(); }
      catch { showError('Could not undo. Please try again.'); }
    });
  }
  async function remove() {
    if (busy) return;
    busy = true;
    const { _id } = project;
    try {
      await deleteProject(_id);
      forgetView(_id);
      leave(_id);
    } catch {
      showError('Could not delete this project. Please try again.');
      busy = false;
    }
  }
  // ── Rename ──
  let newName = $state(untrack(() => project.name)), dupHint = $state('');
  const checkDup = projectNameHint(hint => (dupHint = hint));
  watch(() => [view, newName], () => { if (view === 'rename') checkDup(newName, { id: project._id, name: project.name }); });
  async function rename() {
    const n = newName.trim();
    const { _id, name } = project;
    sheet?.close();
    if (!n || n === name) return;
    const fail = 'Could not rename this project. Please try again.';
    if (await patchProject(_id, { name: n }, fail))
      showToast(`Renamed to "${shortTitle(n)}"`, async () => { await patchProject(_id, { name }, fail); });
  }

  // ── Move to another space ──
  let spaceList = $derived([...$spaces].sort((a, b) => a.position - b.position));
  async function move(spaceId: string) {
    const { _id, name, space_id: from, position } = project;
    if (spaceId === from) { view = 'main'; return; }
    const to = $spaces.find(x => x._id === spaceId)?.name ?? 'another space';
    // Last in its new space, where a person looks for something just moved.
    const last = Math.max(0, ...$projects.filter(p => p.space_id === spaceId).map(p => p.position ?? 0));
    sheet?.close();
    const fail = 'Could not move this project. Please try again.';
    if (await patchProject(_id, { space_id: spaceId, position: last + 1 }, fail))
      showToast(`Moved "${shortTitle(name)}" to ${shortTitle(to)}`, async () => { await patchProject(_id, { space_id: from, position }, fail); });
  }

  let total = $derived(tasks.length + archived.length);
  const nameOf = (colId: string) => project.columns.find(c => c.id === colId)?.name ?? '';
</script>

<Sheet bind:this={sheet} title={view === 'archived' ? 'Archived tasks' : view === 'delete' ? 'Delete this project?' : view === 'rename' ? 'Rename project' : view === 'move' ? 'Move to another space' : project.name} onclose={closed}>
  {#if view === 'main'}
    <div class="p-group">
      {#if list}<button class="p-row" aria-label="Sort: {sort}" onclick={() => then(() => onsort?.())}><span class="p-ico">{@html I.sort}</span>Sort by<span class="p-v">{sort}</span></button>{/if}
      <button class="p-row" aria-label={nFilters ? `Filter, ${nFilters} on` : 'Filter'} onclick={() => then(() => onfilter?.())}><span class="p-ico">{@html I.filter}</span>Filter<span class="p-v">{nFilters ? `${nFilters} on` : 'None'}</span></button>
    </div>
    <div class="p-group tiles" class:five={list}>
      {#if list}
        <button aria-label="Search this project" onclick={() => then(() => onsearch?.())}>{@html I.search}<span>Search</span></button>
        <button aria-label="Select tasks" onclick={() => then(() => onselect?.())}>{@html I.check}<span>Select</span></button>
      {/if}
      <button class:pale={!hasNote} aria-label={hasNote ? 'Notes' : 'Notes, empty'} onclick={() => then(() => push({ k: 'notes', id: project._id }))}>{@html I.note}<span>Notes</span></button>
      <button aria-label={project.pinned ? 'Unpin project' : 'Pin project'} onclick={pin}>{@html I.pin}<span>{project.pinned ? 'Unpin' : 'Pin'}</span></button>
      <button aria-label="Rename project" onclick={() => { newName = project.name; view = 'rename'; }}>{@html I.pen}<span>Rename</span></button>
      <button aria-label="Edit statuses" onclick={() => then(() => push({ k: 'statuses', id: project._id }))}>{@html I.status}<span>Statuses</span></button>
      <button aria-label="Move to another space" disabled={spaceList.length < 2} onclick={() => view = 'move'}>{@html I.moveTo}<span>Move</span></button>
      <button aria-label="Archived tasks, {archived.length}" onclick={() => view = 'archived'}>{@html I.history}<span>Archived</span>{#if archived.length}<span class="k">{archived.length.toLocaleString()}</span>{/if}</button>
      <button aria-label="Archive project" disabled={busy} onclick={archive}>{@html I.arch}<span>Archive</span></button>
      <button class="danger" aria-label="Delete project" onclick={() => view = 'delete'}>{@html I.trash}<span>Delete</span></button>
    </div>
  {:else if view === 'archived'}
    {#if archived.length}
      <div class="p-group">
        {#each long.of(archived) as t (t._id)}
          <div class="p-row">
            <span class="p-k"><span>{t.title}</span><span class="p-sub">{nameOf(t.column_id)}</span></span>
            <button class="p-tbtn" onclick={() => restore(t)}>Restore</button>
          </div>
        {/each}
      </div>
      {#if long.more(archived)}{#key long.shown}<div {@attach long.end}></div>{/key}{/if}
    {:else}
      <p class="p-empty">No archived tasks.</p>
    {/if}
    <button class="p-row cancel" onclick={() => view = 'main'}>Back</button>
  {:else if view === 'rename'}
    <!-- svelte-ignore a11y_autofocus -->
    <input class="p-fld" bind:this={renameEl} bind:value={newName} aria-label="Project name" autofocus enterkeyhint="done"
      onkeydown={(e) => { if (e.key === 'Enter') rename(); }} />
    {#if dupHint}<p class="p-say">{dupHint}</p>{/if}
    <button class="p-go" use:needsInput={{ why: !newName.trim() && 'Name the project first', field: () => renameEl }} onclick={rename}>Save</button>
    <button class="p-row cancel" onclick={() => view = 'main'}>Cancel</button>
  {:else if view === 'move'}
    <div class="p-group">
      {#each spaceList as sp (sp._id)}
        <button class="p-row" aria-pressed={sp._id === project.space_id} onclick={() => move(sp._id)}>
          <span class="p-dot" style="background:{soften(sp.color)}"></span>
          <span class="p-k"><span>{sp.name}</span></span>
          {#if sp._id === project.space_id}<span class="p-tick">{@html I.check}</span>{/if}
        </button>
      {/each}
    </div>
    <button class="p-row cancel" onclick={() => view = 'main'}>Cancel</button>
  {:else}
    <p class="p-say">
      Deletes <b>{project.name}</b>{#if total}{' and its '}<b>{total} {total === 1 ? 'task' : 'tasks'}</b>{#if archived.length}, archived ones included{/if}{/if}. Can't be undone.
    </p>
    <button class="p-go danger" disabled={busy} onclick={remove}>Delete project</button>
    <button class="p-row cancel" onclick={() => view = 'main'}>Cancel</button>
  {/if}
</Sheet>

<style>
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); padding: 4px; margin-bottom: 4px; }
  .tiles.five { grid-template-columns: repeat(5, 1fr); }
  .tiles button {
    display: flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 6px; min-width: 0; min-height: 68px; padding: 12px 2px 0; border: 0; border-radius: 10px; background: none; cursor: pointer;
    color: var(--text); font: inherit; font-size: var(--p-fs-s); transition: background var(--dur-hover) var(--ease-hover);
  }
  .tiles button:active { background: var(--col-bg); }
  .tiles button:disabled { opacity: .45; cursor: default; }
  .tiles button.danger { color: var(--danger); }
  .tiles span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tiles :global(svg.i) { width: 21px; height: 21px; }
  /* A count on its own line: beside the word it would be cut. Icons stay level across the row. */
  .tiles .k { margin-top: -5px; font-size: var(--p-fs-xs); color: var(--faint); }
  /* The note's icon is pale while empty, dark once something is written. */
  .tiles .pale :global(svg.i) { color: color-mix(in srgb, var(--faint) 72%, transparent); }
  .cancel { justify-content: center; font-weight: 600; margin-top: 4px; }
</style>
