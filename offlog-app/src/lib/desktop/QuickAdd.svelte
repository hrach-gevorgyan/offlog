<script lang="ts">
  import { createEventDispatcher, onMount, onDestroy, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { literalTitle, type SharedDraft } from '../share';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, quickAddIn, quickAddOut, revealIn, revealOut, exitMs } from '../motion';
  import { projects, reloadTasks, spaces, showError, activeProjectId } from '../store';
  import { createTask, findTasksByTitleInProject, ensureFreshTagColor } from '../db';
  import { closeOnBack, isTopLayer } from '../modalStack';
  import { trapFocus } from '../focusTrap';
  import CustomSelect from './CustomSelect.svelte';
  import { parseQuickAdd } from '../nlpParse';
  import { fmtTime, fmtDay, dayOf } from '../utils';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = false;
  onMount(() => { __introReady = true; });

  // Seeds the due date when opened from Month view's "Add task" on a
  // tapped day. A typed date phrase (parsed.due_date) still wins.
  export let initialDueDate: string | null = null;
  // Shared from another app (a tablet shows this layout): the title, plus a note.
  export let shared: SharedDraft | null = null;

  const dispatch = createEventDispatcher<{ close: void; closing: void; created: void }>();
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
    dispatch('closing');
    setTimeout(() => dispatch('close'), exitMs.large);
  });

  let title = shared ? literalTitle(shared.title, get(projects)) : '';
  let body = shared?.body ?? '';
  let projectId = '';
  let projectManuallyChosen = false;
  let inputEl: HTMLInputElement;
  let saving = false;

  // Defaults to the project open (or last open), else the first one.
  $: if (!projectId && $projects.length) projectId = $projects.find(p => p._id === $activeProjectId)?._id ?? $projects[0]._id;

  $: projectOptions = $projects.map(p => {
    const sp = $spaces.find(s => s._id === p.space_id);
    return { value: p._id, label: p.name, group: sp?.name ?? '' };
  });

  // Live parse on every keystroke -- pure, cheap regex work, no debounce
  // needed. It only changes the dropdown's selection, and never overrides a
  // project the user picked by hand (projectManuallyChosen).
  // A bare time lands on the day this was opened for (Month view's Add task).
  $: parsed = parseQuickAdd(title, $projects, new Date(), initialDueDate ? new Date(initialDueDate + 'T12:00:00') : undefined);
  $: if (parsed.projectId && !projectManuallyChosen) projectId = parsed.projectId;
  // A typed date phrase wins over the prefilled default.
  $: effectiveDueDate = parsed.due_date ?? initialDueDate;

  // Duplicate-title nudge: a hint only, never blocking the create-and-close
  // flow. Scoped to the target project — see findTasksByTitleInProject() in
  // db.ts.
  let duplicateTitleHint = '';
  let titleCheckTimer: ReturnType<typeof setTimeout> | undefined;
  $: { clearTimeout(titleCheckTimer); titleCheckTimer = setTimeout(() => checkTitleDuplicate(parsed.title, projectId), 350); }
  async function checkTitleDuplicate(t: string, pid: string) {
    if (!t || !pid) { duplicateTitleHint = ''; return; }
    const matches = await findTasksByTitleInProject(pid, t);
    duplicateTitleHint = matches.length ? `A task titled "${t}" already exists in this project.` : '';
  }
  onDestroy(() => clearTimeout(titleCheckTimer));

  function onProjectChange() { projectManuallyChosen = true; }

  const PRIORITY_LABEL: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High' };

  // Syntax cheat-sheet popover: inline help anchored to a button, not a
  // modal, so it stays a local popover (outside-click + its own Escape
  // handling) rather than a closeOnBack()-tracked overlay. Mirrors
  // CustomSelect.svelte's onWindowClick/Escape pattern.
  let showHelp = false;
  let helpTriggerEl: HTMLButtonElement;
  let helpPanelEl: HTMLDivElement;
  function toggleHelp() { showHelp = !showHelp; }
  function onWindowClickForHelp(e: MouseEvent) {
    if (!showHelp) return;
    const t = e.target as Node;
    if (helpTriggerEl?.contains(t) || helpPanelEl?.contains(t)) return;
    showHelp = false;
  }
  // Window-level, not on the title input, so Escape works wherever focus
  // is. It closes the help popover first, then the panel.
  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !isTopLayer(requestClose)) return;
    if (showHelp) showHelp = false;
    else requestClose();
  }

  onMount(async () => { await tick(); inputEl?.focus(); });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') doAdd();
  }

  async function doAdd() {
    // A second Enter (or a held one) while the first add is in flight.
    if (saving) return;
    const t = parsed.title;
    if (!t || !projectId) return;
    saving = true;
    const proj = $projects.find(p => p._id === projectId);
    if (!proj) { saving = false; return; }
    const firstCol = proj.columns[0]?.id;
    if (!firstCol) { saving = false; showError("This project has no statuses, so there's nowhere to add this task. Add a status first."); return; }
    try {
      // Before createTask, not after: once the task is saved these tags
      // are themselves the "already persisted" record, and
      // ensureFreshTagColor would see each one as not-new and skip it.
      // Sequential, not parallel -- each #tag needs to see the color the
      // previous one in this same line just claimed, the same way typing
      // tags one at a time into CardDetail does.
      for (const tag of parsed.tags) {
        const others = parsed.tags.filter(x => x !== tag);
        try { await ensureFreshTagColor(tag, others); }
        catch (e) { console.warn('tag color assignment failed', e); }
      }
      await createTask(projectId, proj.space_id, firstCol, t, {
        priority: parsed.priority ?? undefined,
        due_date: effectiveDueDate,
        reminder_at: parsed.reminder_at,
        tags: parsed.tags.length ? parsed.tags : undefined,
        ...(body ? { body } : {}),
      });
      await reloadTasks();
      title = ''; body = '';
      projectManuallyChosen = false;
      dispatch('created');
      requestClose();
    } catch {
      showError('Could not create task. Please try again.');
    } finally {
      saving = false;
    }
  }
</script>

<svelte:window on:click={onWindowClickForHelp} on:keydown={onWindowKeydown} />

<!-- svelte-ignore a11y-no-static-element-interactions a11y-click-events-have-key-events -->
{#if __introReady}
<div class="scrim" on:click={() => requestClose()} in:fade={scrimIn} out:fade={scrimOut}></div>

<div class="panel" role="dialog" aria-modal="true" aria-label="Quick add task" use:trapFocus in:quickAddIn out:quickAddOut>
  <div class="panel-head">
    <div class="panel-title">Add task</div>
    <button
      bind:this={helpTriggerEl}
      class="help-btn"
      class:active={showHelp}
      on:click={toggleHelp}
      aria-label="Quick add syntax help"
      aria-expanded={showHelp}
      aria-controls="quickadd-help-panel"
    >?</button>
  </div>

  {#if showHelp}
    <div id="quickadd-help-panel" class="help-panel" role="note" bind:this={helpPanelEl} in:fade={revealIn} out:fade={revealOut}>
      <div class="help-title">Type it in plain text — Quick Add picks these out automatically:</div>
      <dl class="help-list">
        <dt>Date</dt><dd><code>tomorrow</code>, <code>friday</code>, <code>next fri</code>, <code>in 3 days</code>, <code>aug 3</code>, <code>25 dec</code></dd>
        <dt>Time</dt><dd><code>at 5pm</code>, <code>17:30</code> — sets a reminder</dd>
        <dt>Priority</dt><dd><code>!high</code>, <code>!low</code>, <code>!!</code>, <code>!!!</code></dd>
        <dt>Tag</dt><dd><code>#errand</code> — repeat for more than one</dd>
        <dt>Project</dt><dd><code>@fitness</code> — matches a project by name</dd>
        <dt>Escape</dt><dd>a backslash keeps the next word as text (<code>\friday</code>, <code>\#</code>); wrap the whole title in <code>"quotes"</code> to turn parsing off entirely</dd>
      </dl>
      <div class="help-example">"Log workout tomorrow at 6am !high #fitness @fitness"</div>
    </div>
  {/if}

  <input
    bind:this={inputEl}
    bind:value={title}
    class="title-input"
    placeholder="Task title… try “tomorrow 5pm !high #errand @project”"
    enterkeyhint="done"
    on:keydown={onKey}
  />

  {#if parsed.raw}
    <div class="parsed-chips">
      <span class="chip chip-raw">Quoted — parsing off</span>
    </div>
  {:else if effectiveDueDate || parsed.priority || parsed.tags.length || parsed.matchedProjectLabel}
    <div class="parsed-chips">
      {#if effectiveDueDate}
        <span class="chip chip-date">
          {fmtDay(dayOf(effectiveDueDate))}
          {#if parsed.reminder_at}· {fmtTime(new Date(parsed.reminder_at))}{/if}
        </span>
      {/if}
      {#if parsed.priority}<span class="chip chip-priority">{PRIORITY_LABEL[parsed.priority]}</span>{/if}
      {#each parsed.tags as tag}<span class="chip chip-tag">#{tag}</span>{/each}
      {#if parsed.matchedProjectLabel}<span class="chip chip-project">→ {parsed.matchedProjectLabel}</span>{/if}
    </div>
  {/if}

  {#if body}<p class="shared-note">{body}</p>{/if}
  {#if duplicateTitleHint}<p class="dup-name-hint">{duplicateTitleHint}</p>{/if}

  <div class="row">
    <div class="proj-select-wrap">
      <CustomSelect options={projectOptions} bind:value={projectId} placement="up" on:change={onProjectChange} />
    </div>

    <div class="actions">
      <button class="cancel-btn" on:click={() => requestClose()}>Cancel</button>
      <button class="add-btn" on:click={doAdd} disabled={!parsed.title || saving}>
        {saving ? 'Adding…' : 'Add task'}
      </button>
    </div>
  </div>
</div>
{/if}

<style>
  /* .scrim is defined globally in app.css */

  .panel {
    position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
    width: min(480px, 95vw); z-index: 501;
    background: var(--surface); border: 1px solid var(--glass-edge);
    border-radius: var(--r-xl); box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-3);
    padding: 16px 18px; display: flex; flex-direction: column; gap: 12px;
  }

  .panel-head { display: flex; align-items: center; justify-content: space-between; }
  .panel-title { font-size: var(--fs-l); color: var(--text); font-weight: 700; }

  .help-btn {
    width: 22px; height: 22px; border-radius: 50%; border: 1px solid var(--glass-edge);
    background: none; color: var(--muted); font-size: var(--fs-xs); font-weight: 700;
    line-height: 1; cursor: pointer; display: flex; align-items: center; justify-content: center;
    transition: color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover);
  }
  .help-btn:hover, .help-btn.active { color: var(--text); border-color: var(--glass-edge-hover); }

  .help-panel { border-radius: var(--r-l); border: 1px solid var(--glass-edge); padding: 10px 14px; font-size: var(--fs-s); }
  .help-title { color: var(--muted); margin-bottom: 8px; line-height: 1.4; }
  .help-list { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 0; }
  .help-list dt { color: var(--muted); font-size: var(--fs-xs); align-self: baseline; }
  .help-list dd { margin: 0; color: var(--text); }
  .help-list code {
    font-family: var(--mono); font-size: var(--fs-xs); background: var(--col-bg);
    padding: 1px 5px; border-radius: 4px; color: var(--text);
  }
  .help-example { margin-top: 10px; color: var(--muted); font-style: italic; font-size: var(--fs-xs); }

  .title-input {
    width: 100%; border: 1px solid var(--glass-edge); border-radius: 999px;
    height: 42px; padding: 0 16px; font-size: var(--fs-l); font-family: inherit;
    background: none; color: var(--text); outline: none;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
    box-sizing: border-box;
  }
  /* Focus is a soft glow round a brighter edge, not a hard ring. */
  .title-input:focus { border-color: color-mix(in srgb, var(--accent) 55%, var(--glass-edge)); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent), 0 0 16px color-mix(in srgb, var(--accent) 18%, transparent); }
  .title-input::placeholder { color: var(--faint); }

  /* Live preview of what nlpParse.ts picked out of the title -- only
     rendered when something was actually recognized, so a plain-text
     quick add (the common case) shows nothing extra. */
  .parsed-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: -4px; }
  .dup-name-hint { font-size: var(--fs-xs); color: var(--due-soon-ink); margin: -4px 0 0; line-height: 1.3; }
  .chip {
    font-size: var(--fs-xs); font-weight: 600; padding: 3px 9px; border-radius: 999px;
    background: var(--rail-bg); color: var(--muted);
  }
  .shared-note { margin: -4px 0 0; font-size: var(--fs-s); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip-raw { color: var(--muted); font-style: italic; }

  .row { display: flex; align-items: center; gap: 10px; }

  .proj-select-wrap { flex: 1; min-width: 0; }
  /* The task window's controls: round outlined select and buttons. */
  .proj-select-wrap :global(.custom-select .cs-trigger) { background: none; border-color: var(--glass-edge); border-radius: 999px; min-height: 34px; padding: 0 14px; font-size: var(--fs-s); }
  .proj-select-wrap :global(.custom-select .cs-trigger:hover) { border-color: var(--glass-edge-hover); }

  .actions { display: flex; gap: 7px; flex-shrink: 0; }

  .cancel-btn {
    height: 34px; padding: 0 16px; border-radius: 999px;
    border: 1px solid var(--glass-edge); cursor: pointer;
    background: none; color: var(--text); font-size: var(--fs-s); font-weight: 600;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .cancel-btn:hover { border-color: var(--glass-edge-hover); background: color-mix(in srgb, var(--text) 4%, transparent); }

  /* Settings' Done pill: outlined, a shade stronger, never a solid block. */
  .add-btn {
    height: 34px; padding: 0 16px; border-radius: 999px; cursor: pointer;
    border: 1px solid color-mix(in srgb, var(--text) 24%, transparent);
    background: color-mix(in srgb, var(--text) 7%, transparent); color: var(--text); font-size: var(--fs-s); font-weight: 600;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .add-btn:disabled { opacity: .45; cursor: default; }
  .add-btn:not(:disabled):hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }
</style>
