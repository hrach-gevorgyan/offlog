<script lang="ts">
  import Empty from '../Empty.svelte';
  // Archived projects as a phone page: ArchivedProjectsManager's behaviour.
  import { onMount } from 'svelte';
  import { getProjects, getArchivedProjects, archiveProject, unarchiveProject, deleteProject, subscribe } from '../../db';
  import { reloadTasks, showError, activeProjectId, spaces } from '../../store';
  import { confirmAction } from '../../confirm';
  import type { ProjectDoc } from '../../types';
  import TopBar from '../TopBar.svelte';
  import Sheet from '../Sheet.svelte';
  import { showToast } from '../nav';
  import { shortTitle } from '../../undoToast';
  import { soften } from '../../tagColors';
  import { I } from '../icons';
  import { forgetView } from '../project/actions';

  let active = $state.raw<ProjectDoc[]>([]);
  let archived = $state.raw<ProjectDoc[]>([]);
  let loaded = $state(false);

  async function load() {
    try {
      [active, archived] = await Promise.all([getProjects(), getArchivedProjects()]);
    } catch {
      showError('Could not load archived projects. Please try again.');
    } finally {
      loaded = true;
    }
  }
  onMount(() => {
    load();
    return subscribe(() => load());
  });

  let spaceOf = $derived((p: ProjectDoc) => $spaces.find(s => s._id === p.space_id));

  let pickerOpen = $state(false);
  let pickerSession = $state(0);
  function openPicker() { pickerSession++; pickerOpen = true; }

  // Archive runs after the sheet has finished closing: its history entry
  // must be popped before anything else opens or the two race.
  let afterClose: (() => void) | null = null;
  function pick(p: ProjectDoc, close: () => void) { afterClose = () => doArchive(p); close(); }
  function onPickerClosed() {
    pickerOpen = false;
    const fn = afterClose;
    afterClose = null;
    fn?.();
  }

  // After a write has landed: a failed reload must not be reported as a
  // failed write.
  async function refresh() {
    await load();
    try { await reloadTasks(); } catch { /* lists catch up on the next change */ }
  }

  // Reversible, so it acts at once and offers Undo.
  async function doArchive(p: ProjectDoc) {
    try {
      await archiveProject(p._id!);
    } catch {
      showError('Could not archive project. Please try again.');
      return;
    }
    // An archived project left as the active one blanks the board.
    if ($activeProjectId === p._id) activeProjectId.set('');
    await refresh();
    showToast(`Archived project "${shortTitle(p.name)}"`, async () => {
      try {
        await unarchiveProject(p._id!);
      } catch {
        showError('Could not undo. Please try again.');
        return;
      }
      await refresh();
    });
  }

  async function doRestore(p: ProjectDoc) {
    try {
      await unarchiveProject(p._id!);
    } catch {
      showError('Could not restore project. Please try again.');
      return;
    }
    await refresh();
    showToast(`Restored "${shortTitle(p.name)}"`);
  }

  async function doDelete(p: ProjectDoc) {
    if (!(await confirmAction(`Delete project "${p.name}" and all its tasks? This can't be undone.`, { danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await deleteProject(p._id!);
    } catch {
      showError('Could not delete project. Please try again.');
      return;
    }
    forgetView(p._id!);
    await refresh();
  }
</script>

<TopBar title="Archived projects" />

{#if loaded}
  {#if archived.length === 0}<Empty title="No archived projects" text="Archived projects rest here, out of the way." />{/if}
  {#if archived.length || active.length}
    <div class="p-group">
      {#each archived as p (p._id)}
        {@const s = spaceOf(p)}
        <div class="p-row item">
          <span class="p-k">
            <span class="name">{p.name}</span>
            {#if s}<span class="p-sub sp"><span class="p-dot" style:background={soften(s.color)}></span>{s.name}</span>{/if}
          </span>
          <button class="p-tbtn" onclick={() => doRestore(p)} aria-label="Restore {p.name}">Restore</button>
          <button class="p-ib del" onclick={() => doDelete(p)} aria-label="Delete {p.name}">{@html I.trash}</button>
        </div>
      {/each}
      {#if active.length}
        <button class="p-row acc" onclick={openPicker}>
          <span class="p-ico">{@html I.plus}</span>Archive a project
        </button>
      {/if}
    </div>
  {/if}
{/if}

{#if pickerOpen}
  {#key pickerSession}
    <Sheet title="Archive a project" onclose={onPickerClosed}>
      {#snippet children({ close })}
            <div class="p-group">
          {#each active as p (p._id)}
            <button class="p-row" onclick={() => pick(p, close)}><span class="p-k"><span>{p.name}</span></span></button>
          {/each}
        </div>
                {/snippet}
        </Sheet>
  {/key}
{/if}

<style>
  .item { cursor: default; gap: 4px; padding-right: 6px; }
  /* Names wrap, never truncate. */
  .p-row.item .p-k > .name { white-space: normal; overflow-wrap: anywhere; }
  .sp { display: flex; align-items: center; gap: 6px; }
  .p-row.acc .p-ico { color: var(--accent); }
  .p-row.item:active { background: none; }
  .del { color: var(--faint); }
  .del:active { color: var(--danger); }
</style>
