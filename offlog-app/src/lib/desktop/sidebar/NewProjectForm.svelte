<script lang="ts">
  import { spaces, projects, showError } from '../../store';
  import { createProject, createProjectFromTemplate, findProjectsByName } from '../../db';
  import CustomSelect from '../CustomSelect.svelte';

  interface Props {
    spaceId: string;
    onclose: () => void;
  }

  let { spaceId, onclose }: Props = $props();

  let newProjectName = $state('');
  // Duplicate-name nudge — never blocks creation, just a hint dismissed
  // by typing something else. Checked
  // on every keystroke rather than debounced: findProjectsByName() is a
  // single in-memory array scan (getProjects() is already cached-cheap
  // at this app's scale), not worth debouncing.
  let duplicateProjectHint = $state('');
  async function checkProjectNameDuplicate(name: string) {
    const trimmed = name.trim();
    if (!trimmed) { duplicateProjectHint = ''; return; }
    const matches = await findProjectsByName(trimmed);
    if (!matches.length) { duplicateProjectHint = ''; return; }
    const spaceNames = matches.map(p => $spaces.find(s => s._id === p.space_id)?.name ?? 'another space');
    duplicateProjectHint = `A project named "${trimmed}" already exists in ${[...new Set(spaceNames)].join(', ')}.`;
  }
  // Template mode is a separate explicit step (not folded into the
  // blur-to-submit input above) — the template CustomSelect's own click
  // would otherwise blur the name input and prematurely submit a blank
  // project before the user picks a template.
  let templateMode = $state(false);
  let templateProjectId = $state('');
  let copyOpenTasks = $state(false);

  // Escape's keydown handler calls closeAddProject(), but Escape also
  // blurs the input in some browsers, and blur fires its own
  // doAddProject() independently -- whichever runs first, the other still
  // runs after, so "Escape to cancel" would still create the project.
  // Set synchronously in the Escape handler before closeAddProject()
  // runs, and checked by the blur handler, so a cancel always wins.
  let cancellingAddProject = $state(false);

  async function doAddProject() {
    if (cancellingAddProject) return;
    const name = newProjectName.trim();
    if (!name) { closeAddProject(); return; }
    if (templateMode && !templateProjectId) return; // Create button is disabled for this case too; belt and suspenders
    try {
      if (templateMode) {
        await createProjectFromTemplate(spaceId, name, templateProjectId, copyOpenTasks);
      } else {
        await createProject(spaceId, name);
      }
      newProjectName = '';
    } catch {
      showError('Could not create project. Please try again.');
    }
    closeAddProject();
  }

  function closeAddProject() {
    duplicateProjectHint = '';
    templateMode = false;
    templateProjectId = '';
    copyOpenTasks = false;
    onclose();
  }
</script>

<div class="new-project-form">
  <!-- svelte-ignore a11y_autofocus -->
  <input autofocus class="new-project-input" bind:value={newProjectName}
    placeholder="Project name…"
    enterkeyhint="done"
    oninput={() => checkProjectNameDuplicate(newProjectName)}
    onkeydown={(e) => { if (e.key === 'Enter') doAddProject(); if (e.key === 'Escape') { cancellingAddProject = true; closeAddProject(); } }}
    onblur={() => { if (!templateMode) doAddProject(); }}
    onfocus={(e) => {
      // The on-screen keyboard can leave this input scrolled
      // out of view within the narrow sidebar drawer,
      // especially in landscape where the keyboard eats a much
      // bigger share of the already-short viewport. Delayed
      // past one frame so this runs
      // after adjustResize has actually finished shrinking the
      // layout viewport -- scrolling immediately on focus races
      // that resize and can measure the pre-keyboard geometry.
      const el = e.currentTarget as HTMLElement;
      setTimeout(() => el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
    }}
  />
  {#if duplicateProjectHint}<p class="dup-name-hint">{duplicateProjectHint}</p>{/if}
  {#if !templateMode}
    {#if $projects.length > 0}
      <!-- mousedown|preventDefault: clicking this must not blur the name
           input first — a plain click blurs (submitting a blank project
           via the input's blur) before this button's click even
           fires, since blur precedes click in the browser's event order. -->
      <button type="button" class="template-toggle" onmousedown={(e) => e.preventDefault()} onclick={() => templateMode = true}>Copy from a project…</button>
    {/if}
  {:else}
    <CustomSelect
      options={$projects.map(p => ({ value: p._id, label: p.name }))}
      bind:value={templateProjectId}
      placeholder="Choose a project…"
    />
    <label class="template-checkbox">
      <input type="checkbox" bind:checked={copyOpenTasks} />
      Also copy its open tasks
    </label>
    <div class="template-actions">
      <button type="button" onmousedown={(e) => e.preventDefault()} onclick={closeAddProject}>Cancel</button>
      <button type="button" class="template-create-btn" disabled={!templateProjectId} onmousedown={(e) => e.preventDefault()} onclick={doAddProject}>Create</button>
    </div>
  {/if}
</div>

<style>
  .template-toggle {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-s); text-align: left; padding: 0 .1rem;
    transition: color var(--dur-hover) var(--ease-hover);
  }
  .template-toggle:hover { color: var(--accent); }
  .template-checkbox {
    display: flex; align-items: center; gap: 6px;
    font-size: var(--fs-s); color: var(--muted); cursor: pointer; padding: 0 .1rem;
  }
</style>
