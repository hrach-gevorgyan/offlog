<script lang="ts">
  import { needsInput } from '../shared/needsInput';
  import { takeRestoredDraft, watchTyped, keepForPhoneLayout, type QuickDraft } from './reopen';
  import { watch } from '../watch.svelte';
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import type { TaskDoc } from '../types';
  import { projects, spaces, reloadTasks, showError } from '../store';
  import { createTask, findTasksByTitleInProject, ensureFreshTagColor } from '../db';
  import { haptic } from '../haptics';
  import { permissionState, requestPermission } from '../notifications';
  import { parseQuickAdd, type ParsedSpan } from '../nlpParse';
  import { lastProject, rememberProject, keyboardHeight, trackKeyboard } from './quickadd/memory';
  import { PRIORITY_LABEL, PRIORITY_COLOR } from '../constants';
  import { confirmRequest } from '../confirm';
  import { localDateStr, onDay } from '../utils';
  import { duePill, shortDate, reminderWhen } from './format';
  import { literalTitle, type SharedDraft } from '../share';
  import { I } from './icons';
  import { showToast, isPhone, actions } from './nav';
  import { soften } from '../tagColors';
  import Sheet from './Sheet.svelte';
  import { fade, slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../motion';
  import Pick from './task/Pick.svelte';
  import Panel from './quickadd/Panel.svelte';
  import DueSheet from './task/DueSheet.svelte';
  import ReminderPanel from './quickadd/ReminderPanel.svelte';
  import { toSegments } from '../shared/parsedSegments';
  import ProjectPanel from './quickadd/ProjectPanel.svelte';
  import TagsPanel from './quickadd/TagsPanel.svelte';

  interface Props {
    // Opened from a project (and its status) or from an Agenda day.
    projectId?: string | null;
    columnId?: string | null;
    dueDate?: string | null;
    // Shared from another app: fills in the title and becomes the note.
    shared?: SharedDraft | null;
    oncreated?: (detail: TaskDoc) => void;
    onclose?: () => void;
  }

  let {
    projectId = null,
    columnId = null,
    dueDate = null,
    shared = null,
    oncreated,
    onclose
  }: Props = $props();

  let sheet = $state<Sheet>()!;
  let input = $state<HTMLTextAreaElement>()!;
  // A draft put back (Android restarted the app, or the phone layout came
  // back) keeps the place it was first opened from.
  const restored = untrack(() => shared ? null : takeRestoredDraft());
  const from = restored?.from ?? untrack(() => ({ projectId, columnId, dueDate }));
  let text = $state(untrack(() => shared ? literalTitle(shared.title, get(projects)) : restored?.text ?? ''));
  let body = $state(untrack(() => restored?.body ?? shared?.body ?? ''));
  let saving = $state(false);
  let showHelp = $state(false);

  type PanelKind = 'due' | 'project' | 'priority' | 'tags' | 'reminder';
  const PANEL_TITLE: Record<PanelKind, string> = { due: 'Date', project: 'Project', priority: 'Priority', tags: 'Tags', reminder: 'Reminder' };
  let panel = $state.raw<PanelKind | null>(null);
  let panelSession = $state(0);
  let panelRef = $state<Panel>();
  let afterPanel: (() => void) | null = null;

  // A value picked in a panel beats the same thing typed in the text;
  // undefined = never picked. The typed token still leaves the title.
  let pickedProject = $state<string | undefined>(restored?.pickedProject);
  let pickedDue = $state<string | null | undefined>(restored?.pickedDue);
  let pickedPriority = $state<1 | 2 | 3 | null | undefined>(restored?.pickedPriority);
  let pickedReminder = $state<string | null | undefined>(restored?.pickedReminder);
  let addedTags = $state.raw<string[]>(restored?.addedTags ?? []);
  let removedTags = $state.raw<string[]>(restored?.removedTags ?? []);
  const draft = (): QuickDraft => ({ text, body, pickedProject, pickedDue, pickedPriority, pickedReminder, addedTags, removedTags, from });
  onDestroy(watchTyped(draft));
  // Removed without a close while the phone layout went away.
  let closed = false;
  const openedAsPhone = get(isPhone);
  // "More details" opens the new task only once the sheet has left history,
  // so the task screen is not popped with it.
  let openAfter: TaskDoc | null = null;
  function onSheetClosed() { closed = true; onclose?.(); if (openAfter) actions.openTask(openAfter); }
  onDestroy(() => { if (!closed && openedAsPhone && !get(isPhone) && (text || body)) keepForPhoneLayout(draft()); });

  const exists = (id: string | null | undefined) => !!id && $projects.some(p => p._id === id);
  const remembered = lastProject();

  function dueText(d: string | null): string {
    if (!d) return 'No date';
    return d < localDateStr(new Date()) ? shortDate(d) : duePill(d)!.text;
  }
  const reminderText = (iso: string) => reminderWhen(iso);

  // Set chips lead, so a value just parsed is on screen rather than past the
  // row's edge; otherwise Reminder sits next to Date. A newly set chip
  // scrolls the row back to its start.
  const CHIP_ORDER: PanelKind[] = ['due', 'reminder', 'priority', 'tags'];
  let chipOn = $state.raw<Record<PanelKind, boolean>>()!;
  let chipsEl = $state<HTMLDivElement>()!;
  let setCount = 0, fadeEnd = $state(false);
  function revealSet(n: number) {
    if (n > setCount && chipsEl) chipsEl.scrollLeft = 0;
    setCount = n;
  }
  function updateFade() {
    fadeEnd = !!chipsEl && chipsEl.scrollLeft + chipsEl.clientWidth < chipsEl.scrollWidth - 1;
  }

  // The input's own text is transparent; a mirror behind it draws the same
  // text with recognised tokens tinted. Both must share every metric that
  // affects glyph placement (font, size, line-height, padding); the mirror
  // also makes the field as tall as the text wraps to.
  let field = $state<HTMLDivElement>()!;
  // The chips changed, so may whether the row runs past its edge. A plain
  // $effect, not watch(): it has to measure after the new chips are drawn.
  $effect(() => {
    void [chipList, due, reminder, project, priority, tagText];
    updateFade();
  });

  // Tapping a highlighted token offers to keep it as text: a backslash goes
  // in front of it (the parser's own escape), so the choice survives any
  // later edit and stays visible and undoable in the text itself.
  let keep = $state.raw<{ span: ParsedSpan; word: string } | null>(null);
  function onTitleTap() {
    const c = input.selectionStart;
    const s = c !== null && c === input.selectionEnd ? parsed.spans.find(x => c >= x.start && c <= x.end) : undefined;
    keep = s ? { span: s, word: text.slice(s.start, s.end) } : null;
    // The offer sits at the start of the chip row; bring it into view.
    if (keep && chipsEl) chipsEl.scrollLeft = 0;
  }
  async function keepAsText() {
    if (!keep) return;
    const at = keep.span.start, caret = Math.max(input.selectionStart ?? at, at) + 1;
    text = text.slice(0, at) + '\\' + text.slice(at);
    keep = null;
    await tick();
    input?.setSelectionRange(caret, caret);
  }

  // A panel takes the keyboard's place at the keyboard's height, so the
  // title and chips do not move when one swaps for the other. 10px is the
  // panel's top margin.
  const PICK_FALLBACK = 280, PICK_MIN = 220;
  let kbHeight = $state(keyboardHeight());

  // No 'None': a task without one is Low, so Low is how a typed !high is undone.
  const PRIORITIES = ([3, 2, 1] as const).map(p => ({ value: String(p), label: PRIORITY_LABEL[p], dot: soften(PRIORITY_COLOR[p]) }));

  // Hint only, never blocking: a same-titled task in the target project.
  let dupHint = $state('');
  let dupTimer: ReturnType<typeof setTimeout> | undefined;
  // A slow lookup must not overwrite the answer for a newer title.
  let dupSeq = 0;
  async function checkDup(t: string, pid: string | null) {
    const mine = ++dupSeq;
    if (!t || !pid) { dupHint = ''; return; }
    try {
      const m = await findTasksByTitleInProject(pid, t);
      if (mine !== dupSeq) return;
      dupHint = m.length ? `${$projects.find(p => p._id === pid)?.name ?? 'This project'} already has a task with this name.` : '';
    } catch { if (mine === dupSeq) dupHint = ''; }
  }

  // A panel and the keyboard never share the screen: the WebView shrinks
  // by the keyboard's height (adjustResize), which left a panel no room.
  // Opening a panel drops the keyboard; leaving one by a pick, Done or a
  // tap on the title brings it back. Switching panels keeps it down.
  function openPanel(k: PanelKind) { input?.blur(); showHelp = false; keep = null; panelSession++; panel = k; }
  function closePanel() { panelRef?.close(); }
  function onChip(k: PanelKind) {
    if (panel === k) toTitle();
    else if (panel) { afterPanel = () => openPanel(k); closePanel(); }
    else openPanel(k);
  }
  // Focus inside the tap's own handler: Android raises the keyboard only
  // for a focus() made during a user gesture.
  function toTitle() { input?.focus(); closePanel(); }
  function onTitleFocus() { if (panel) closePanel(); }
  async function onPanelClosed() {
    panel = null;
    const next = afterPanel;
    afterPanel = null;
    if (next) { next(); return; }
    await tick();
    if (!panel) input?.focus();
  }
  // The panel's history layer sits above the sheet's, so it goes first.
  function closeSheet() {
    if (panel) { afterPanel = () => sheet?.close(); closePanel(); }
    else sheet?.close();
  }

  // The date panel is shorter than its presets and month together: it opens
  // with the picked day, or else today, in view.
  function showDay(node: HTMLElement) {
    const frame = requestAnimationFrame(() => {
      const body = node.querySelector<HTMLElement>('.body');
      const day = body?.querySelector<HTMLElement>('.day.on') ?? body?.querySelector<HTMLElement>('.day.today');
      if (!body || !day) return;
      const over = day.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
      if (over > 0) body.scrollTop += over + 8;
    });
    return () => cancelAnimationFrame(frame);
  }

  function pickDue(v: string) { pickedDue = v || null; toTitle(); }
  function pickPriority(v: string) { pickedPriority = v ? (Number(v) as 1 | 2 | 3) : null; toTitle(); }
  function pickProject(id: string) { pickedProject = id; toTitle(); }
  function pickReminder(v: string) { pickedReminder = v || null; toTitle(); }
  function toggleTag(t: string) {
    if (tags.includes(t)) {
      if (addedTags.includes(t)) addedTags = addedTags.filter(x => x !== t);
      else removedTags = [...removedTags, t];
    } else if (removedTags.includes(t)) removedTags = removedTags.filter(x => x !== t);
    else addedTags = [...addedTags, t];
  }

  // Add and ? leave the title focused, so the keyboard does not drop and
  // rise again under the finger.
  const holdFocus = (e: MouseEvent) => e.preventDefault();

  // Escape and the scrim close an open panel before the sheet: both are
  // caught in the capture phase, ahead of the sheet's own handlers.
  function onKeyCapture(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !panel || e.defaultPrevented || get(confirmRequest)) return;
    e.preventDefault();
    closePanel();
  }
  function onClickCapture(e: MouseEvent) {
    if (!panel || !(e.target as Element).classList?.contains('psheet-scrim')) return;
    e.stopPropagation();
    closeSheet();
  }

  let stopKeyboard = () => {};
  onMount(async () => {
    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('click', onClickCapture, true);
    window.addEventListener('resize', updateFade);
    stopKeyboard = trackKeyboard(h => (kbHeight = h));
    await tick();
    // A chip tapped before this tick already took the keyboard down.
    if (!panel) input?.focus();
    // A long shared title shows its start, though the caret is at the end.
    if (shared && field) field.scrollTop = 0;
  });
  onDestroy(() => {
    clearTimeout(dupTimer);
    window.removeEventListener('keydown', onKeyCapture, true);
    window.removeEventListener('click', onClickCapture, true);
    window.removeEventListener('resize', updateFade);
    stopKeyboard();
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); }
  }
  // Some Android keyboards send Enter only as a line break.
  function onBeforeInput(e: InputEvent) {
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); add(); }
  }

  async function add(open = false) {
    const t = parsed.title, p = project, tagList = tags;
    if (!t || !p || saving) return;
    // A status only applies inside the project it was opened from.
    const col = p._id === from.projectId && from.columnId && p.columns.some(c => c.id === from.columnId) ? from.columnId : p.columns[0]?.id;
    if (!col) return;
    const overrides = {
      priority: priority ?? undefined,
      due_date: due,
      reminder_at: reminder,
      tags: tagList.length ? tagList : undefined,
      ...(body ? { body } : {}),
    };
    saving = true;
    try {
      // Sequential and before createTask: each new tag must see the colour
      // the previous one just claimed, and must not yet exist on a task.
      for (const tag of tagList) {
        try { await ensureFreshTagColor(tag, tagList.filter(x => x !== tag)); }
        catch (e) { console.warn('tag color assignment failed', e); }
      }
      const doc = await createTask(p._id, p.space_id, col, t, overrides);
      haptic('confirm');
      rememberProject(p._id);
      // A first reminder is when Android is asked for notifications.
      const perm = get(permissionState);
      if (reminder && perm === 'default') requestPermission();
      // Outside the write's error path: the task exists, so a failed reload
      // must not invite a retry that would create it twice.
      try { await reloadTasks(); } catch { /* lists catch up on the next change */ }
      text = ''; body = '';
      oncreated?.(doc);
      if (open) openAfter = doc;
      closeSheet();
      if (open) return;
      // No Undo here: deleteTask would raise its own undo toast and leave
      // the task in the Recycle bin.
      // Inside its own project the status is the useful part: it may not be
      // the one on screen (+ on the done status adds to the first).
      const where = p._id === from.projectId && p.columns.length > 1 ? p.columns.find(c => c.id === col)?.name : null;
      if (reminder && perm === 'denied') showToast(`Added to ${where ?? p.name}. Android is blocking reminders, so this one won't pop up.`, undefined, { label: 'Allow', run: () => { requestPermission(); } });
      else showToast(`Added to ${where ?? p.name}`);
    } catch {
      showError('Could not create task. Please try again.');
    } finally {
      saving = false;
    }
  }
  // A title is one line, however it wraps: pasted line breaks become spaces.
  watch(() => text, () => { if (text.includes('\n')) text = text.replace(/\s*\n\s*/g, ' '); });
  let parsed = $derived(parseQuickAdd(text, $projects, new Date(), from.dueDate ? new Date(from.dueDate + 'T12:00:00') : undefined));
  // The project on screen was deleted elsewhere: the sheet shows No project
  // and asks, rather than adding to whichever project comes next.
  let lost = $state(false);
  let targetId = $derived((exists(pickedProject) && pickedProject)
    || parsed.projectId
    || (lost ? null : (exists(from.projectId) && from.projectId)
      || (exists(remembered) && remembered)
      || $projects[0]?._id || null));
  let shownId: string | null = null;
  watch(() => [targetId, $projects], () => {
    if (!lost && shownId && shownId !== targetId && !exists(shownId)) {
      lost = true;
      if (panel !== 'project') onChip('project');
      return;
    }
    shownId = targetId;
  });
  let project = $derived($projects.find(p => p._id === targetId));
  let space = $derived($spaces.find(s => s._id === project?.space_id));
  // A typed date also beats the prefilled one.
  let due = $derived(pickedDue !== undefined ? pickedDue : parsed.due_date ?? from.dueDate);
  let priority = $derived(pickedPriority !== undefined ? pickedPriority : parsed.priority);
  // A typed time goes with a date picked in the panel.
  let typedReminder = $derived(parsed.reminder_at && pickedDue ? onDay(parsed.reminder_at, pickedDue) : parsed.reminder_at);
  let reminder = $derived(pickedReminder !== undefined ? pickedReminder : typedReminder);
  let tags = $derived([...parsed.tags.filter(t => !removedTags.includes(t)), ...addedTags.filter(t => !parsed.tags.includes(t))]);
  // Highlighted only once the project was chosen, by hand or by @mention.
  let projectSet = $derived(exists(pickedProject) || !!parsed.projectId);
  let tagText = $derived(tags.length ? `${tags[0]}${tags.length > 1 ? ` +${tags.length - 1}` : ''}` : 'Tag');
  watch(() => [due, reminder, projectSet, priority, tags], () => { chipOn = { due: !!due, reminder: !!reminder, project: projectSet, priority: !!priority, tags: tags.length > 0 }; });
  let chipList = $derived([...CHIP_ORDER.filter(k => chipOn[k]), ...CHIP_ORDER.filter(k => !chipOn[k])]);
  watch(() => chipOn, () => revealSet(CHIP_ORDER.filter(k => chipOn[k]).length));
  let segments = $derived(toSegments(text, parsed.spans));
  let pickHeight = $derived(Math.max(PICK_MIN, kbHeight ?? PICK_FALLBACK) - 10);
  watch(() => [parsed, targetId], () => { clearTimeout(dupTimer); dupTimer = setTimeout(() => checkDup(parsed.title, targetId), 350); });
  // Add and More details wait for a title (and a project); tapped early, they say so.
  let needs = $derived(!parsed.title ? { why: 'Type a title first', field: () => input }
    : { why: !project && 'Pick a project first', onblocked: () => onChip('project') });
</script>

<Sheet bind:this={sheet} label="Add task" float onclose={onSheetClosed}>
  <!-- One column capped at the sheet's own room: the compose row and chips
       stay put; only the help or the panel below them scrolls. -->
  <div class="qa-root">
    <div class="top">
      <button class="proj" class:on={projectSet} aria-expanded={panel === 'project'} onclick={() => onChip('project')} aria-label="Project: {project?.name ?? 'none'}">
        {#if space}<span class="p-dot" style="background:{soften(space.color)}"></span>{/if}<span class="pname">{project?.name ?? 'No project'}</span>{@html I.chev}
      </button>
      <button class="more" onmousedown={holdFocus} use:needsInput={needs} onclick={() => add(true)} disabled={saving}>More details</button>
      <button class="help" class:on={showHelp} onmousedown={holdFocus} onclick={() => (showHelp = !showHelp)} aria-label="Quick Add syntax help" aria-expanded={showHelp}>?</button>
    </div>

    <div class="field" bind:this={field}>
      <div class="text">
        <div class="mirror" aria-hidden="true">{#each segments as s}{#if s.kind}<mark class="tok">{s.text}</mark>{:else}{s.text}{/if}{/each}</div>
        <textarea
          rows="1" bind:this={input} bind:value={text} class="qa" placeholder="What needs doing?"
          autocomplete="off" enterkeyhint="done" aria-label="Task title" onkeydown={onKey} onbeforeinput={onBeforeInput} onfocus={onTitleFocus}
          onclick={onTitleTap} oninput={() => (keep = null)}
        ></textarea>
      </div>
    </div>

    <div class="bar">
      <div class="p-chips chips" class:fade-end={fadeEnd} bind:this={chipsEl} onscroll={updateFade}>
        {#if keep}
          <button class="p-chip keep" onmousedown={holdFocus} onclick={keepAsText} aria-label="Keep “{keep.word}” as text">{@html I.x}<span class="p-name">Keep “{keep.word}” as text</span></button>
        {/if}
        {#each chipList as k (k)}
          {#if k === 'due'}
            <button class="p-chip" class:on={!!due} aria-expanded={panel === 'due'} onclick={() => onChip('due')} aria-label="Due: {dueText(due)}">{@html I.date}{due ? dueText(due) : 'Date'}</button>
          {:else if k === 'reminder'}
            <button class="p-chip" class:on={!!reminder} aria-expanded={panel === 'reminder'} onclick={() => onChip('reminder')} aria-label="Reminder: {reminder ? reminderText(reminder) : 'none'}">{@html I.bell}{#if reminder}{reminderText(reminder)}{/if}</button>
          {:else if k === 'priority'}
            <button class="p-chip" class:on={!!priority} aria-expanded={panel === 'priority'} onclick={() => onChip('priority')} aria-label="Priority: {priority ? PRIORITY_LABEL[priority] : 'not set'}">{@html I.flag}{priority ? PRIORITY_LABEL[priority] : 'Priority'}</button>
          {:else}
            <button class="p-chip" class:on={tags.length > 0} aria-expanded={panel === 'tags'} onclick={() => onChip('tags')} aria-label="{tagText}{tags.length ? `. Tags: ${tags.join(', ')}` : ', none set'}">{@html I.tag}{tagText}</button>
          {/if}
        {/each}
      </div>
      <button class="send" onmousedown={holdFocus} use:needsInput={needs} onclick={() => add()} disabled={saving} aria-label="Add">{@html I.up}</button>
    </div>

    {#if body}
      <div class="snote">
        <span class="snote-ic">{@html I.pen}</span><span class="snote-t">{body}</span>
        <button class="p-ib" onmousedown={holdFocus} onclick={() => (body = '')} aria-label="Remove note">{@html I.x}</button>
      </div>
    {/if}
    {#if parsed.raw || !project}
      <p class="note">{#if !project}Create a project first{:else}Quoted, parsing off{/if}</p>
    {:else if text.trim() && !parsed.title}
      <p class="note">Add a title: everything typed so far was read as details</p>
    {/if}
    {#if dupHint}<p class="warn">{dupHint}</p>{/if}

    {#if showHelp}
      <div class="helpbox" role="note" in:slide={revealIn} out:slide={revealOut}>
        <p>Type it in plain text. These are picked out for you:</p>
        <dl>
          <dt>Date</dt><dd><code>tomorrow</code>, <code>friday</code>, <code>next fri</code>, <code>in 3 days</code>, <code>aug 3</code>, <code>25 dec</code></dd>
          <dt>Time</dt><dd><code>at 5pm</code>, <code>17:30</code> sets a reminder</dd>
          <dt>Priority</dt><dd><code>!high</code>, <code>!low</code>, <code>!!</code>, <code>!!!</code></dd>
          <dt>Tag</dt><dd><code>#errand</code>, repeat for more</dd>
          <dt>Project</dt><dd><code>@fitness</code> matches a project by name</dd>
          <dt>Escape</dt><dd>Tap a highlighted word to keep it as text, or type <code>\</code> before it: <code>\friday</code>, <code>\#42</code>. Wrap the whole title in <code>"quotes"</code> to turn parsing off.</dd>
        </dl>
      </div>
    {/if}

    {#if panel}
      <div class="pick" style:height="{pickHeight}px" in:fade={revealIn} {@attach panel === 'due' ? showDay : null}>
        {#key panelSession}
          <Panel bind:this={panelRef} title={PANEL_TITLE[panel]} onclose={onPanelClosed} ondone={toTitle}>
            {#if panel === 'due'}
              <DueSheet value={due} onpick={(v) => pickDue(v)} />
            {:else if panel === 'priority'}
              <Pick options={PRIORITIES} current={priority ? String(priority) : ''} onpick={(v) => pickPriority(v)} />
            {:else if panel === 'project'}
              <ProjectPanel current={targetId} onpick={(v) => pickProject(v)} />
            {:else if panel === 'tags'}
              <TagsPanel selected={tags} ontoggle={(v) => toggleTag(v)} onadd={(v) => toggleTag(v)} />
            {:else}
              <ReminderPanel value={reminder} dueDate={due ?? null} onpick={(v) => pickReminder(v)} />
            {/if}
          </Panel>
        {/key}
      </div>
    {/if}
  </div>
</Sheet>

<style>
  /* Sheet.svelte: max-height 88dvh, a 16px handle zone, 12px bottom padding. The WebView resizes with the keyboard (adjustResize),
     so dvh is the room actually left above it. */
  .qa-root {
    display: flex; flex-direction: column;
    max-height: calc(88dvh - 16px - 12px - 2px);
  }
  .top, .bar, .snote, .note, .warn { flex: none; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .proj, .help { position: relative; border: 0; background: none; font: inherit; font-size: var(--p-fs-s); cursor: pointer; border-radius: 999px; color: var(--muted); transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover); }
  .proj { display: inline-flex; align-items: center; gap: 7px; min-width: 0; height: 32px; padding: 0 10px; font-weight: 500; }
  .proj.on { color: var(--text); }
  .proj::before, .help::before { content: ''; position: absolute; inset: -6px 0; }
  .proj :global(svg.i) { width: 13px; height: 13px; opacity: .7; transform: rotate(90deg); }
  .proj[aria-expanded="true"], .help.on, .proj:active, .help:active { background: var(--rail-bg); color: var(--text); }
  .pname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .help { width: 44px; height: 32px; padding: 0; font-weight: 600; color: var(--faint); flex-shrink: 0; }
  /* Adds the task and opens it, for steps, files, notes and the rest. */
  .more { position: relative; flex-shrink: 0; margin-left: auto; border: 0; background: none; font: inherit; font-size: var(--p-fs-s); font-weight: 600; color: var(--accent-ink); padding: 0 10px; height: 32px; border-radius: 999px; cursor: pointer; }
  .more::before { content: ''; position: absolute; inset: -6px 0; }
  .more:active { background: var(--rail-bg); }
  .more:disabled { color: var(--faint); cursor: default; }
  /* Five lines, then it scrolls: text and mirror together. */
  .field { flex: 0 1 auto; min-height: 44px; max-height: calc(5 * 1.45 * 19px + 12px); overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; margin: 0 0 6px; }
  .field::-webkit-scrollbar { display: none; }
  .text { position: relative; }
  /* .qa and .mirror must stay metric-identical, or the caret drifts off the text. */
  .qa, .mirror { box-sizing: border-box; width: 100%; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; font: inherit; font-size: 19px; font-weight: 500; line-height: 1.45; letter-spacing: -.01em; padding: 6px 10px; border: 0; margin: 0; }
  .qa { position: absolute; inset: 0; height: 100%; resize: none; overflow: hidden; outline: none; background: none; color: transparent; caret-color: var(--accent); }
  .qa::placeholder { color: var(--faint); font-weight: 400; }
  .mirror { min-height: calc(1.45 * 19px + 12px); color: var(--text); pointer-events: none; }
  .tok {
    color: var(--accent-ink); border-radius: 4px; box-decoration-break: clone; -webkit-box-decoration-break: clone;
    background: color-mix(in srgb, var(--accent) 15%, transparent); box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 15%, transparent);
  }
  .bar { display: flex; align-items: center; gap: 8px; }
  .send {
    position: relative; width: 38px; height: 38px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; flex-shrink: 0;
    background: var(--text); color: var(--bg); display: flex; align-items: center; justify-content: center;
  }
  .send::before { content: ''; position: absolute; inset: -5px; }
  .send:not(:disabled):active { opacity: .8; }
  .send:disabled { opacity: .28; cursor: default; }
  /* A scrolling row clips overflow on both axes; padding keeps the chips'
     44px tap extension inside it. */
  .p-chips.chips { flex: 1; min-width: 0; gap: 2px; padding: 7px 0; margin: -3px 0; }
  .chips .p-chip { min-height: 36px; padding-inline: 10px; border-color: transparent; font-weight: 500; }
  .chips .p-chip.on { background: var(--rail-bg); color: var(--text); box-shadow: none; }
  .chips .p-chip::before { top: -4px; bottom: -4px; }
  .chips .p-chip[aria-expanded="true"] { background: var(--sel-fill); color: var(--text); box-shadow: var(--sel-ring); }
  .keep .p-name { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chips .p-chip.keep { color: var(--accent-ink); }
  /* Overflow cue: the row's far edge fades while more chips sit past it. */
  .p-chips.fade-end {
    -webkit-mask-image: linear-gradient(to right, black calc(100% - 56px), transparent);
    mask-image: linear-gradient(to right, black calc(100% - 56px), transparent);
  }
  .snote { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding-left: 12px; border: 1px solid var(--glass-edge); border-radius: 14px; font-size: var(--p-fs-s); color: var(--muted); }
  .snote-ic { display: flex; flex-shrink: 0; color: var(--faint); }
  .snote-ic :global(svg.i), .snote :global(.p-ib svg.i) { width: 16px; height: 16px; }
  .snote-t { flex: 1; min-width: 0; margin: 8px 0; line-height: 1.4; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .note, .warn { font-size: var(--p-fs-s); margin: 6px 4px 0; }
  .note { color: var(--faint); }
  .warn { color: var(--overdue-ink); }
  /* Shrinkable: they give way before the compose row or the chips do. */
  .helpbox, .pick { flex: 0 1 auto; min-height: 0; margin-top: 10px; }
  .helpbox { overflow-y: auto; overscroll-behavior: contain; background: var(--surface); border-radius: 12px; padding: 10px 12px; font-size: var(--p-fs-s); color: var(--muted); }
  .helpbox p { margin: 0 0 8px; }
  .helpbox dl { display: grid; grid-template-columns: auto 1fr; gap: 5px 10px; margin: 0; }
  .helpbox dt { color: var(--faint); font-size: var(--p-fs-s); font-weight: 600; }
  .helpbox dd { margin: 0; color: var(--text); }
  .helpbox code { font-family: var(--mono); font-size: var(--p-fs-xs); background: var(--col-bg); padding: 1px 5px; border-radius: 4px; color: var(--accent); }
  .pick { display: flex; flex-direction: column; }
  /* Sideways the keyboard leaves about 110px: the title, then everything else
     on one row. */
  @media (orientation: landscape) and (max-height: 500px) {
    .qa-root { flex-flow: row wrap; align-items: center; max-height: calc(94dvh - 20px); overflow: hidden auto; scrollbar-width: none; }
    .qa-root::-webkit-scrollbar { display: none; }
    .qa-root > * { flex: 0 0 100%; min-width: 0; }
    .field { max-height: 44px; margin: 0; }
    .qa-root > .top { order: 1; flex: 0 1 auto; max-width: 40%; }
    .qa-root > .bar { order: 2; flex: 1 1 0; }
    .qa-root > .field ~ :not(.bar) { order: 3; }
    .help { width: 36px; }
  }
</style>
