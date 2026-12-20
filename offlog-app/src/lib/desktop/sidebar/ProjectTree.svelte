<script lang="ts">
  import { needsInput } from '../../shared/needsInput';
  let editEl = $state<HTMLInputElement>();
  import { watch } from '../../watch.svelte';
  import { soften } from '../../tagColors';
  import { spaces, projects, activeSpaceId, activeProjectId, showError } from '../../store';
  import { updateProject } from '../../db';
  import { projectNameHint } from '../../shared/projectNameHint';
  import type { ProjectDoc } from '../../types';
  import CustomSelect from '../CustomSelect.svelte';
  import { offerUndo, shortTitle } from '../../undoToast';
  import { getSpaceIconSvg } from '../../spaceIcons';
  import ProjectRow from './ProjectRow.svelte';
  import NewProjectForm from './NewProjectForm.svelte';
  import { projectsForSpace } from './projectOrder';

  interface Props {
    expandedSpaces: Set<string>;
    isCurrent: (projectId: string) => boolean;
    ontoggle: (spaceId: string) => void;
    onopen: (project: ProjectDoc) => void;
  }

  let { expandedSpaces, isCurrent, ontoggle, onopen }: Props = $props();

  let addingProjectFor = $state<string | null>(null);

  // A project's name and space are edited in place, on its own row.
  let editingProjectId = $state<string | null>(null);
  let editName = $state(''), editSpace = $state('');
  // What the row opened with: only what the person changed is saved, never
  // an old name or space over one another device set meanwhile.
  let editFrom = { name: '', space: '' };
  function startEditProject(p: ProjectDoc) { editingProjectId = p._id; editName = p.name; editSpace = p.space_id; editFrom = { name: p.name, space: p.space_id }; }
  // Same nudge as creating: a rename can make a duplicate just as easily.
  let editDupHint = $state('');
  const checkEditDuplicate = projectNameHint(hint => (editDupHint = hint));
  let editingProject = $derived($projects.find(p => p._id === editingProjectId));
  watch(() => [editingProject, editName], () => { if (editingProject) checkEditDuplicate(editName, { id: editingProject._id, name: editingProject.name }); else editDupHint = ''; });
  async function saveEditProject(p: ProjectDoc) {
    const name = editName.trim();
    if (!name) return;
    const changes: Partial<ProjectDoc> = {};
    if (name !== editFrom.name && name !== p.name) changes.name = name;
    if (editSpace !== editFrom.space && editSpace !== p.space_id) {
      changes.space_id = editSpace;
      // Last in its new space, where a person looks for something just moved.
      changes.position = Math.max(0, ...$projects.filter(x => x.space_id === editSpace).map(x => x.position ?? 0)) + 1;
    }
    editingProjectId = null;
    if (!Object.keys(changes).length) return;
    const before: Partial<ProjectDoc> = { name: p.name, ...(changes.space_id ? { space_id: p.space_id, position: p.position } : {}) };
    const write = async (c: Partial<ProjectDoc>) => {
      await updateProject(p._id, c);
      if (c.space_id && $activeProjectId === p._id) activeSpaceId.set(c.space_id);
    };
    try {
      await write(changes);
    } catch {
      showError('Could not update project. Please try again.');
      return;
    }
    const to = $spaces.find(s => s._id === changes.space_id)?.name;
    offerUndo(`project:${p._id}`, to ? `Moved "${shortTitle(name)}" to ${shortTitle(to)}` : `Renamed to "${shortTitle(name)}"`, () => write(before), true);
  }
</script>

<div class="tree-section">
  {#each $spaces as space (space._id)}
    {@const spaceOpen = expandedSpaces.has(space._id)}
    {@const spProjects = projectsForSpace(space._id, $projects)}
    <div class="space-group">
      <button class="space-header" class:active={$activeSpaceId === space._id} onclick={() => ontoggle(space._id)} aria-expanded={spaceOpen}>
        <svg class="space-chevron" class:open={spaceOpen} viewBox="0 0 10 10" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="2,1 7,5 2,9"/>
        </svg>
        <!-- Deliberately a lighter fill than the collapsed rail's
             space-icon-only: that one needs more contrast against the
             bare rail, this one only has to distinguish spaces by
             color without adding visual noise to the tree. -->
        <span class="space-icon" style="color:color-mix(in srgb, {soften(space.color)} 60%, var(--muted)); background:color-mix(in srgb, var(--text) 5%, transparent)">
          {@html getSpaceIconSvg(space)}
        </span>
        <span class="space-name">{space.name}</span>
      </button>

      {#if spaceOpen}
        <div class="space-projects">
          {#each spProjects as project (project._id)}
            {#if editingProjectId === project._id}
            <div class="new-project-form edit-project-form">
              <!-- svelte-ignore a11y_autofocus -->
              <input autofocus class="new-project-input" bind:this={editEl} bind:value={editName} aria-label="Project name" enterkeyhint="done"
                onkeydown={(e) => { if (e.key === 'Enter') saveEditProject(project); if (e.key === 'Escape') { e.stopPropagation(); editingProjectId = null; } }} />
              {#if editDupHint}<p class="dup-name-hint">{editDupHint}</p>{/if}
              {#if $spaces.length > 1}
                <CustomSelect options={$spaces.map(sp => ({ value: sp._id, label: sp.name }))} bind:value={editSpace} />
              {/if}
              <div class="template-actions">
                <button type="button" onclick={() => (editingProjectId = null)}>Cancel</button>
                <button type="button" class="template-create-btn" use:needsInput={{ why: !editName.trim() && 'Name the project first', field: () => editEl }} onclick={() => saveEditProject(project)}>Save</button>
              </div>
            </div>
            {:else}
            <ProjectRow {project} current={isCurrent(project._id)} onopen={() => onopen(project)} onedit={() => startEditProject(project)} />
            {/if}
          {/each}

          {#if addingProjectFor === space._id}
            <NewProjectForm spaceId={space._id} onclose={() => (addingProjectFor = null)} />
          {:else}
            <button class="add-project-btn" onclick={() => { addingProjectFor = space._id; }}>+ New project</button>
          {/if}
        </div>
      {/if}
    </div>
  {/each}
</div>

<style>
  /* Spaces + Projects are one collapsible tree: each space is a
     collapsible group and its projects nest directly underneath, rather
     than a second separately-labeled list below a divider. */
  .tree-section {
    display: flex; flex-direction: column; gap: .05rem; padding-top: .3rem;
    flex: 1; min-height: 90px; overflow-y: auto;
    /* Room inside the scroll clip for the selected row's glow. */
    padding-inline: 6px; margin-inline: -6px;
  }
  .space-group { display: flex; flex-direction: column; margin-bottom: .05rem; }
  .space-header {
    display: flex; align-items: center; gap: .5rem;
    background: none; border: none; cursor: pointer;
    padding: .4rem .5rem; border-radius: var(--radius-sm);
    color: var(--muted); text-align: left; width: 100%;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .space-header:hover { background: var(--hover); color: var(--text); }
  /* Active space is marked by color plus weight, with no fill, border or
     new color: the same color bump :hover gets, made permanent. Color
     alone is too subtle to spot at a glance, hence .space-name's 700
     weight as a second cue. */
  .space-header.active { color: var(--text); }
  .space-header.active .space-name { font-weight: 600; }
  .space-chevron { flex-shrink: 0; color: var(--faint); transition: transform var(--dur-small) var(--ease-standard), color var(--dur-hover) var(--ease-hover); }
  .space-chevron.open { transform: rotate(90deg); }
  .space-icon {
    width: 22px; height: 22px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
    border-radius: var(--r-s);
  }
  .space-icon :global(svg) { width: 13px; height: 13px; }
  .space-name { font-size: var(--fs-m); font-weight: 500; flex: 1; letter-spacing: -.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .space-projects {
    display: flex; flex-direction: column; gap: .02rem;
    padding: .1rem 0 .3rem 1.55rem;
  }

  /* The rename editor here and NewProjectForm share these. */
  .tree-section :global(.new-project-form) { display: flex; flex-direction: column; gap: 6px; }
  .edit-project-form { padding: 4px 0 6px; }
  .tree-section :global(.new-project-input) {
    padding: .35rem .55rem; font-size: var(--fs-m);
    border: 1px solid var(--glass-edge); border-radius: var(--radius-sm);
    background: var(--surface); color: var(--text); width: 100%;
  }
  .tree-section :global(.new-project-input:focus) { outline: none; border-color: var(--glass-edge-hover); box-shadow: var(--sel-ring); }
  .tree-section :global(.dup-name-hint) { font-size: var(--fs-xs); color: var(--due-soon-ink); margin: 0; line-height: 1.3; }

  .tree-section :global(.template-actions) { display: flex; gap: 6px; justify-content: flex-end; }
  .tree-section :global(.template-actions button) {
    padding: .3rem .6rem; font-size: var(--fs-s); border-radius: var(--radius-sm);
    border: 1px solid var(--glass-edge); background: var(--sel-fill); color: var(--text); cursor: pointer;
  }
  .tree-section :global(.template-create-btn) {
    background: var(--text); color: var(--bg); border-color: var(--text);
  }
  .tree-section :global(.template-create-btn:disabled) { opacity: .5; cursor: default; }

  /* Accent-colored, not --faint/--muted: anything dimmer blends into the
     project rows above, which are --muted themselves. An accent "+ Add"
     CTA marks an action to take, unlike the neutral fills used elsewhere
     in this tree to mark passive "current state". */
  .add-project-btn {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m); font-weight: 500; text-align: left;
    padding: .4rem .55rem; transition: color var(--dur-hover) var(--ease-hover);
  }
  .add-project-btn:hover { color: var(--text); }
</style>
