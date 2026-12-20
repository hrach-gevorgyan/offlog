<script lang="ts">
  import { needsInput } from '../shared/needsInput';
  import { watch } from '../watch.svelte';
  // Quick Add's form, for the panel (QuickAdd) and the small window
  // (QuickAddWindow). No store or db in here: the window has neither.
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { literalTitle, type SharedDraft } from '../share';
  import { parseQuickAdd } from '../nlpParse';
  import { fmtTime, fmtDay, dayOf, onDay } from '../utils';
  import { PRIORITY_COLOR, PRIORITY_LABEL } from '../constants';
  import { toSegments } from '../shared/parsedSegments';
  import { groupProjects } from '../shared/projectGroups';
  import { soften } from '../tagColors';
  import { ICON } from '../shared/iconPaths';
  import type { ProjectDoc, SpaceDoc } from '../types';
  import type { QuickTask } from '../quickCreate';
  import CalendarPicker from './CalendarPicker.svelte';

  interface Props {
    projects: ProjectDoc[];
    spaces: SpaceDoc[];
    activeProjectId?: string;
    // Seeds the due date when opened from Month view's "Add task" on a
    // tapped day. A typed date phrase (parsed.due_date) still wins.
    initialDueDate?: string | null;
    // Shared from another app (a tablet shows this layout): the title, plus a note.
    shared?: SharedDraft | null;
    saving?: boolean;
    error?: string;
    // A hint only, never blocking the create-and-close flow.
    isDuplicate?: ((projectId: string, title: string) => Promise<boolean>) | null;
    onadd?: (detail: QuickTask) => void;
  }

  let {
    projects,
    spaces,
    activeProjectId = '',
    initialDueDate = null,
    shared = null,
    saving = false,
    error = '',
    isDuplicate = null,
    onadd
  }: Props = $props();

  let title = $state.raw(untrack(() => shared ? literalTitle(shared.title, projects) : ''));
  let body = untrack(() => shared?.body ?? '');
  let projectId = $state('');
  let projectManuallyChosen = $state(false);
  let inputEl = $state<HTMLTextAreaElement>()!;

  // No 'None': a task without one is Low, so Low is how a typed !high is undone.
  const PRIORITIES = [[1, 'Low'], [2, 'Medium'], [3, 'High']] as const;

  // A value picked beats the same thing typed; undefined = never picked. A
  // typed time goes with a picked date.
  let pickedDue = $state<string | null>();
  let pickedPriority = $state<1 | 2 | 3 | null>();

  let duplicateTitleHint = $state('');
  let titleCheckTimer: ReturnType<typeof setTimeout> | undefined;
  async function checkTitleDuplicate(t: string, pid: string) {
    if (!t || !pid || !isDuplicate) { duplicateTitleHint = ''; return; }
    duplicateTitleHint = await isDuplicate(pid, t) ? `A task titled "${t}" already exists in this project.` : '';
  }
  onDestroy(() => clearTimeout(titleCheckTimer));

  // The date, priority or project list, opened inside the form.
  type PanelKind = 'due' | 'priority' | 'project';
  let panel = $state.raw<PanelKind | null>(null);
  const toggle = (k: PanelKind) => { panel = panel === k ? null : k; };
  // Escape closes it first; true when there was one to close.
  export function closePanel(): boolean {
    const was = !!panel;
    panel = null;
    if (was) focus();
    return was;
  }
  function pickDue(v: string) { pickedDue = v || null; closePanel(); }
  function pickPriority(v: 1 | 2 | 3 | null) { pickedPriority = v; closePanel(); }
  function pickProject(id: string) { projectId = id; projectManuallyChosen = true; closePanel(); }

  export async function focus() { await tick(); inputEl?.focus(); }
  onMount(focus);

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    submit();
  }

  function submit() {
    // A second Enter (or a held one) while the first add is in flight.
    if (saving || !parsed.title || !projectId) return;
    onadd?.({ title: parsed.title, projectId, priority, due_date: due, reminder_at: reminder, tags: parsed.tags, body });
  }
  // Defaults to the project open (or last open), else the first one.
  watch(() => [projectId, projects, activeProjectId], () => { if (!projectId && projects.length) projectId = projects.find(p => p._id === activeProjectId)?._id ?? projects[0]._id; });
  // A title is one line, however it wraps: pasted line breaks become spaces.
  watch(() => title, () => { if (title.includes('\n')) title = title.replace(/\s*\n\s*/g, ' '); });
  // Live parse on every keystroke -- pure, cheap regex work, no debounce
  // needed. It only changes the chosen project, and never overrides a
  // project the user picked by hand (projectManuallyChosen).
  // A bare time lands on the day this was opened for (Month view's Add task).
  let parsed = $derived(parseQuickAdd(title, projects, new Date(), initialDueDate ? new Date(initialDueDate + 'T12:00:00') : undefined));
  watch(() => [parsed, projectManuallyChosen], () => { if (parsed.projectId && !projectManuallyChosen) projectId = parsed.projectId; });
  let project = $derived(projects.find(p => p._id === projectId));
  let groups = $derived(groupProjects(spaces, projects));
  let space = $derived(spaces.find(sp => sp._id === project?.space_id));
  let due = $derived(pickedDue !== undefined ? pickedDue : parsed.due_date ?? initialDueDate);
  let priority = $derived(pickedPriority !== undefined ? pickedPriority : parsed.priority);
  let reminder = $derived(parsed.reminder_at && pickedDue ? onDay(parsed.reminder_at, pickedDue) : parsed.reminder_at);
  // A reminder on its own day (no date, or a typed one) still names that day.
  let dueText = $derived(due ? fmtDay(dayOf(due), { weekday: true }) + (reminder ? `, ${fmtTime(new Date(reminder))}` : '')
    : reminder ? `${fmtDay(new Date(reminder), { weekday: true })}, ${fmtTime(new Date(reminder))}` : 'Date');
  watch(() => [parsed, projectId], () => { clearTimeout(titleCheckTimer); titleCheckTimer = setTimeout(() => checkTitleDuplicate(parsed.title, projectId), 350); });
  // The box's own text is transparent; a mirror under it draws the same text
  // with the understood words lit, and makes the box as tall as it wraps to.
  let segments = $derived(toSegments(title, parsed.spans));
  // Add waits for a title (and a project); clicked early, it says so.
  let needs = $derived(!parsed.title ? { why: 'Type a title first', field: () => inputEl }
    : { why: !projectId && 'Pick a project first', onblocked: () => { panel = 'project'; } });
</script>

<div class="top">
  <button type="button" class="proj" aria-expanded={panel === 'project'} aria-label="Project: {project?.name ?? 'none'}" onclick={() => toggle('project')}>
    {#if space}<i style:background={soften(space.color)}></i>{/if}<span>{project?.name ?? 'No project'}</span>
    <svg viewBox="0 0 10 6" width="9" height="6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg>
  </button>
</div>

<div class="field">
  <div class="mirror" aria-hidden="true">{#each segments as s}{#if s.kind}<mark>{s.text}</mark>{:else}{s.text}{/if}{/each}</div>
  <textarea
    rows="1"
    bind:this={inputEl}
    bind:value={title}
    class="title-input"
    placeholder="Add a task, like “friday 5pm !high #home”"
    aria-label="Task title"
    autocomplete="off"
    enterkeyhint="done"
    onkeydown={onKey}
  ></textarea>
</div>

{#if !projects.length}<p class="say">Create a project first, then add tasks to it.</p>{/if}
{#if parsed.raw}<p class="say">Quoted, so nothing in it is read as a date or tag</p>
{:else if title.trim() && !parsed.title}<p class="say">Add a title: everything typed so far was read as details</p>{/if}
{#if body}<p class="say cut">{body}</p>{/if}
{#if error}<p class="say err" role="alert">{error}</p>{/if}
{#if duplicateTitleHint}<p class="say warn">{duplicateTitleHint}</p>{/if}

<div class="bar">
  <button type="button" class="chip" class:on={!!due || !!reminder} class:open={panel === 'due'} aria-expanded={panel === 'due'} aria-label="Date: {dueText === 'Date' ? 'none' : dueText}" onclick={() => toggle('due')}>
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.date}</svg>{dueText}
  </button>
  <button type="button" class="chip" class:on={!!priority} class:open={panel === 'priority'} aria-expanded={panel === 'priority'} aria-label="Priority: {priority ? PRIORITY_LABEL[priority] : 'none'}" onclick={() => toggle('priority')}>
    {#if priority}<i style:background={PRIORITY_COLOR[priority]}></i>{PRIORITY_LABEL[priority]}
    {:else}<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.flag}</svg>Priority{/if}
  </button>
  <button type="button" class="go" use:needsInput={needs} onclick={submit} disabled={saving} title="Add task (Enter)" aria-label="Add task">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
  </button>
</div>

{#if panel}
  <div class="drawer">
    {#if panel === 'due'}
      <CalendarPicker inline value={due ?? ''} onchange={(v) => pickDue(v)} />
    {:else if panel === 'priority'}
      <div class="opts" role="group" aria-label="Priority">
        {#each PRIORITIES as [v, label]}
          <button type="button" class="chip" class:open={priority === v} aria-pressed={priority === v} onclick={() => pickPriority(v)}><i style:background={PRIORITY_COLOR[v]}></i>{label}</button>
        {/each}
      </div>
    {:else}
      <div class="list" role="group" aria-label="Project">
        {#each groups as g (g.id)}
          {#if g.name}<div class="gname"><i style:background={g.dot}></i>{g.name}</div>{/if}
          {#each g.items as p (p._id)}
            <button type="button" class="opt" class:sel={p._id === projectId} aria-pressed={p._id === projectId} onclick={() => pickProject(p._id)}>{p.name}</button>
          {/each}
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  i { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
  .top { padding: 12px 14px 0; }
  .proj {
    display: inline-flex; align-items: center; gap: 7px; max-width: 100%; height: 26px; padding: 0 8px; border: 0; border-radius: 999px;
    background: none; color: var(--muted); font: inherit; font-size: var(--fs-s); font-weight: 500; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .proj span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .proj svg { opacity: .7; flex-shrink: 0; }
  .proj:hover, .proj[aria-expanded="true"] { background: var(--rail-bg); color: var(--text); }

  .field { position: relative; margin: 2px 0 8px; }
  /* Both must stay metric-identical, or the caret drifts off the text. */
  .title-input, .mirror {
    white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; box-sizing: border-box; width: 100%;
    font: inherit; font-size: 19px; font-weight: 500; letter-spacing: -.01em; line-height: 1.5; padding: 4px 22px; border: 0; margin: 0; }
  .title-input { position: absolute; inset: 0; height: 100%; resize: none; overflow: hidden; background: none; color: transparent; caret-color: var(--accent); outline: none; }
  .title-input::placeholder { color: var(--faint); font-weight: 400; }
  .title-input::selection { background: color-mix(in srgb, var(--accent) 25%, transparent); }
  .mirror { color: var(--text); pointer-events: none; }
  /* A lit phrase that wraps keeps its rounded ends on both lines. */
  mark { box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  mark {
    color: var(--accent-ink); border-radius: 4px;
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 15%, transparent);
  }

  .say { margin: -4px 22px 8px; font-size: var(--fs-s); color: var(--muted); line-height: 1.35; }
  .cut { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .warn { color: var(--due-soon-ink); }
  .err { color: color-mix(in srgb, var(--danger) 82%, var(--text)); }

  .bar { display: flex; align-items: center; gap: 4px; padding: 0 12px 12px; }
  .chip {
    display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 12px; border: 0; border-radius: 999px; white-space: nowrap;
    background: none; color: var(--muted); font: inherit; font-size: var(--fs-m); font-weight: 500; cursor: pointer;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .chip:hover { background: var(--rail-bg); color: var(--text); }
  .chip.on { background: var(--rail-bg); color: var(--text); }
  .chip.open { background: var(--sel-fill); color: var(--text); box-shadow: var(--sel-ring); }
  .go {
    margin-left: auto; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; flex-shrink: 0; cursor: pointer;
    display: flex; align-items: center; justify-content: center; background: var(--text); color: var(--bg);
    transition: opacity var(--dur-hover) var(--ease-hover);
  }
  .go:disabled { opacity: .28; cursor: default; }
  .go:not(:disabled):hover { opacity: .86; }

  .drawer { border-top: 1px solid var(--line); padding: 12px 14px; }
  .opts { display: flex; gap: 4px; }
  .list { max-height: 232px; overflow-y: auto; display: flex; flex-direction: column; margin: -4px 0; }
  .gname { display: flex; align-items: center; gap: 8px; padding: 8px 10px 4px; font-size: var(--fs-s); color: var(--faint); }
  .opt { padding: 7px 10px; border: 0; border-radius: var(--r-s); background: none; color: var(--text); font: inherit; font-size: var(--fs-m); text-align: left; cursor: pointer; }
  .opt:hover { background: var(--hover); }
  .opt.sel { background: var(--sel-fill); font-weight: 600; }
</style>
