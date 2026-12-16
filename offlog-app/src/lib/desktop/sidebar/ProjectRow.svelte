<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import { activeProjectId, showError } from '../../store';
  import { deleteProject, updateProject } from '../../db';
  import { confirmAction } from '../../confirm';
  import type { ProjectDoc } from '../../types';

  interface Props {
    project: ProjectDoc;
    current: boolean;
    onopen: () => void;
    onedit: () => void;
  }

  let { project, current, onopen, onedit }: Props = $props();

  async function toggleProjectPin() {
    try {
      await updateProject(project._id, { pinned: !project.pinned });
    } catch {
      showError('Could not update project. Please try again.');
    }
  }

  async function doDeleteProject(id: string, name: string) {
    if (!(await confirmAction(`Delete project "${name}" and all its tasks? This can't be undone.`, { danger: true, confirmLabel: 'Delete' }))) return;
    try {
      await deleteProject(id);
      if ($activeProjectId === id) activeProjectId.set('');
    } catch {
      showError('Could not delete project. Please try again.');
    }
  }
</script>

<div class="project-row" class:active={current} class:is-selected={current}>
  <button class="project-btn" aria-current={current ? 'page' : undefined} onclick={onopen}>
    {project.name}
  </button>
  <!-- Laid over the row's right edge, not beside the name: hidden
       buttons that kept their width made every long name wrap. -->
  <div class="proj-actions">
    <button class="proj-pin-btn proj-edit-btn" title="Rename or move project" aria-label="Rename or move {project.name}" onclick={(e) => { e.stopPropagation(); onedit(); }}>
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.pen}</svg>
    </button>
    <button
      class="proj-pin-btn"
      class:pinned={project.pinned}
      title={project.pinned ? 'Unpin project' : 'Pin project'}
      aria-label="{project.pinned ? 'Unpin' : 'Pin'} {project.name}"
      onclick={(e) => { e.stopPropagation(); toggleProjectPin(); }}
    >
      <svg viewBox="0 0 24 24" width="12" height="12" fill={project.pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.pin}</svg>
    </button>
    <button class="proj-delete-btn" title="Delete project" aria-label="Delete project {project.name}" onclick={() => doDeleteProject(project._id, project.name)}>×</button>
  </div>
  {#if project.pinned}
    <span class="proj-pinned-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{@html ICON.pin}</svg>
    </span>
  {/if}
</div>

<style>
  /* opacity 0 at rest: these reveal on row hover, as in most list UIs. A
     pinned project still shows its pin permanently via .pinned below,
     since that state is meaningful without hovering. The (hover: none)
     query further down shows them on touch screens. */
  .proj-pin-btn {
    background: none; border: none; cursor: pointer; padding: .15rem .35rem; min-width: 24px; min-height: 24px;
    color: var(--faint); display: flex; align-items: center; justify-content: center; border-radius: 4px;
    opacity: 0; transition: opacity var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
    flex-shrink: 0;
  }
  .project-row:hover .proj-pin-btn { opacity: .8; }
  .proj-pin-btn:hover { opacity: 1; color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .proj-pin-btn.pinned { opacity: 1; color: var(--accent); }
  .proj-pin-btn:focus-visible, .proj-delete-btn:focus-visible { opacity: 1; }

  .project-row {
    display: flex; align-items: center; position: relative;
    border-radius: var(--radius-sm);
    padding-right: .3rem;
    transition: background var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .project-row:hover, .project-row:focus-within { background: var(--hover); box-shadow: var(--elev-1); }
  .proj-actions {
    position: absolute; top: 0; bottom: 0; right: 0;
    display: flex; align-items: center; padding: 0 .3rem;
    visibility: hidden;
  }
  /* The name fades out under the buttons rather than sitting behind a box. */
  @media (hover: hover) { .project-row:hover .project-btn, .project-row:focus-within .project-btn {
    mask-image: linear-gradient(to right, black calc(100% - 92px), transparent calc(100% - 70px));
  } }
  .project-row:hover .proj-actions, .project-row:focus-within .proj-actions { visibility: visible; }
  .proj-pinned-mark { display: flex; color: var(--accent); padding: 0 .35rem; flex-shrink: 0; }
  .project-row:hover .proj-pinned-mark, .project-row:focus-within .proj-pinned-mark { visibility: hidden; }
  .project-row.active, .project-row.active:hover { background: var(--sel-fill); box-shadow: none; }

  .project-btn {
    flex: 1; background: none; border: none; cursor: pointer;
    padding: .38rem .55rem; color: var(--muted); font-size: var(--fs-m);
    text-align: left; transition: color var(--dur-hover) var(--ease-hover);
  }
  .project-row.active .project-btn { color: var(--text); font-weight: 600; }
  .project-row:hover .project-btn { color: var(--text); }

  .proj-delete-btn {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-xl); padding: .15rem .35rem; min-width: 24px; min-height: 24px;
    border-radius: 4px;
    opacity: 0; transition: opacity var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
    line-height: 1;
  }
  .project-row:hover .proj-delete-btn { opacity: 1; }
  .proj-delete-btn:hover { color: var(--danger); opacity: 1; background: color-mix(in srgb, var(--danger) 12%, transparent); }

  @media (hover: none) {
    .proj-delete-btn { opacity: .7; }
    .proj-pin-btn:not(.pinned) { opacity: .7; }
    /* No hover to reveal the overlay: the buttons sit inline instead. */
    .proj-actions { position: static; visibility: visible; padding: 0; }
    .proj-pin-btn, .proj-delete-btn { min-width: 32px; min-height: 32px; }
    .proj-pinned-mark { display: none; }
  }
</style>
