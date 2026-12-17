<script lang="ts">
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import { projects } from '../../store';
  import { isBlockerResolved } from '../../db';
  import { findDuplicateChecklistItems } from '../../utils';
  import { formatExtrasSummary } from '../../shared/taskHelpers';
  import type { TaskDoc, CustomFieldDef } from '../../types';
  import type { AttachmentDraft } from './attachmentDraft.svelte';
  import RepeatReminderBlock from './RepeatReminderBlock.svelte';
  import ChecklistBlock from './ChecklistBlock.svelte';
  import CustomFieldsBlock from './CustomFieldsBlock.svelte';
  import LinkedBlock from './LinkedBlock.svelte';
  import AttachmentsBlock from './AttachmentsBlock.svelte';

  // "More details": Repeat and Reminder, Checklist, Custom fields, Linked and
  // Attachments, each as its own compact block. Extras always starts
  // collapsed, regardless of what is already filled in underneath -- never
  // auto-open it just because it has content. The values stay CardDetail's,
  // which saves them all at once.
  interface Props {
    task: TaskDoc;
    showExtras: boolean;
    showAttachmentsBlock: boolean;
    recurrenceStr: string;
    recurrenceIntervalStr: string;
    recurrenceWeekdaysOnly: boolean;
    recurrence: 'daily' | 'weekly' | 'monthly' | null;
    recurrenceInterval: number;
    due_date: string;
    reminder_at: string;
    remindOnDue: boolean;
    skipToNext: () => void;
    checklist: { text: string; done: boolean }[];
    checklistInput: string;
    toggleChecklistItem: (i: number) => void;
    removeChecklistItem: (i: number) => void;
    addChecklistItem: () => void;
    onChecklistKey: (e: KeyboardEvent) => void;
    setChecklist: (next: { text: string; done: boolean }[]) => void;
    customFields: CustomFieldDef[];
    customValues: Record<string, string | number | null>;
    relatedTasks: TaskDoc[];
    blockingTasks: TaskDoc[];
    linkInput: string;
    linkSuggestions: TaskDoc[];
    addLink: (kind: 'related' | 'blocked', otherId: string) => void;
    removeLink: (kind: 'related' | 'blocked', otherId: string) => void;
    onopenRelated?: (taskId: string) => void;
    draft: AttachmentDraft;
    openAttachment: (key: string, filename: string) => void;
    saveAttachment: (key: string, filename: string) => void;
  }

  let {
    task, showExtras = $bindable(), showAttachmentsBlock = $bindable(),
    recurrenceStr = $bindable(), recurrenceIntervalStr = $bindable(), recurrenceWeekdaysOnly = $bindable(),
    recurrence, recurrenceInterval, due_date, reminder_at = $bindable(), remindOnDue = $bindable(), skipToNext,
    checklist, checklistInput = $bindable(), toggleChecklistItem, removeChecklistItem, addChecklistItem, onChecklistKey, setChecklist,
    customFields, customValues = $bindable(),
    relatedTasks, blockingTasks, linkInput = $bindable(), linkSuggestions, addLink, removeLink, onopenRelated,
    draft, openAttachment, saveAttachment,
  }: Props = $props();

  // One select only -- "Not repeating" by default, Day/Week/Month as the
  // other options. Picking a real option reveals the rest of the row
  // (interval number, Weekdays-only pill, Skip-this-one pill) inline, all
  // sharing one explicit control height so the input/select/pills don't
  // render at three different heights.
  const recurrenceOptions = [
    { value: '', label: 'Not repeating' },
    { value: 'daily', label: 'Day' },
    { value: 'weekly', label: 'Week' },
    { value: 'monthly', label: 'Month' },
  ];

  // Each of the blocks inside Extras has its own collapse, under the
  // same never-auto-open rule as the outer Extras toggle: each stays
  // collapsed until clicked, regardless of whether it has content.
  let showRepeatReminder = $state(false);
  let showChecklistBlock = $state(false);
  let showCustomFieldsBlock = $state(false);
  let showLinkedBlock = $state(false);
  // Cap how many custom fields show by default — a project with a dozen
  // fields defined shouldn't turn every card into a long form. Anything
  // past the cap is one click away, not hidden entirely.
  const VISIBLE_FIELD_CAP = 3;
  let showAllFields = $state(false);

  function onFilesPicked(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ''; // allow picking the same filename again later
    draft.attachFiles(files);
  }

  function projectNameFor(t: TaskDoc): string {
    return $projects.find(p => p._id === t.project_id)?.name ?? '—';
  }

  let duplicateChecklistItems = $derived(findDuplicateChecklistItems(checklist));
  let lastColByProject = $derived(Object.fromEntries($projects.map(p => [p._id, p.columns.at(-1)?.id])));
  let unresolvedBlockers = $derived(blockingTasks.filter(b => !isBlockerResolved(b, lastColByProject)));
  let visibleFields = $derived(showAllFields ? customFields : customFields.slice(0, VISIBLE_FIELD_CAP));
  let extrasSummaryLines = $derived(formatExtrasSummary(reminder_at, recurrence, recurrenceInterval, recurrenceWeekdaysOnly, checklist, relatedTasks, blockingTasks, unresolvedBlockers.length, draft.attachments, ''));
</script>

<div class="collapsible-section">
  <button type="button" class="section-toggle extras-toggle" onclick={() => showExtras = !showExtras} aria-expanded={showExtras}>
    <span class="extras-title">More details</span>
    {#if !showExtras}
      <span class="details-summary">
        <span class="details-summary-line">{extrasSummaryLines[0]}</span>
        {#if extrasSummaryLines[1]}<span class="details-summary-line">{extrasSummaryLines[1]}</span>{/if}
      </span>
    {/if}
    <svg class="section-chevron" class:open={showExtras} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
  </button>
  {#if showExtras}
    <div class="extras-panel" in:slide={revealIn} out:slide={revealOut}>

      <RepeatReminderBlock
        {task} bind:showRepeatReminder {recurrenceOptions} bind:recurrenceStr
        bind:recurrenceIntervalStr bind:recurrenceWeekdaysOnly {due_date}
        bind:reminder_at bind:remindOnDue {skipToNext}
      />

      <ChecklistBlock
        bind:showChecklistBlock {checklist} bind:checklistInput {duplicateChecklistItems}
        {toggleChecklistItem} {removeChecklistItem} {addChecklistItem} {onChecklistKey} {setChecklist}
      />

      {#if customFields.length > 0}
        <CustomFieldsBlock
          bind:showCustomFieldsBlock {customFields} {visibleFields}
          bind:customValues bind:showAllFields {VISIBLE_FIELD_CAP}
        />
      {/if}

      <LinkedBlock
        bind:showLinkedBlock {relatedTasks} {blockingTasks} {unresolvedBlockers} {lastColByProject}
        bind:linkInput {linkSuggestions} {projectNameFor} {addLink} {removeLink}
        onopenRelated={(v) => onopenRelated?.(v)}
      />

      <AttachmentsBlock
        bind:showAttachmentsBlock attachments={draft.attachments} thumbnailUrls={draft.thumbnailUrls} attachmentBusy={draft.busy}
        attachmentError={draft.error} {openAttachment} {saveAttachment} removeAttachment={(key) => draft.remove(key)} {onFilesPicked}
      />

    </div>
  {/if}
</div>

<style>
  /* Copied from CardDetail, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
  .extras-panel :global(.reminder-field) { display: flex; flex-direction: column; gap: .35rem; }
  /* flex-wrap:wrap, not nowrap + horizontal scroll: a scrollbar on a
     compact modal control row reads worse on mobile than
     .remind-on-due-row dropping to a full line below the date picker. */
  .extras-panel :global(.reminder-row) { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  /* The picker takes flex:1 so leftover row width goes to it; the
     checkbox sizes to its content instead (flex:0 0 auto, on
     .remind-on-due-row below). Giving the checkbox flex:1 stretches it
     past its own nowrap text and leaves visible dead space. */
  .extras-panel :global(.reminder-row .cal-field) { flex: 1; min-width: 150px; }
  .extras-panel :global(.reminder-hint) {
    font-size: var(--fs-xs); color: var(--faint); line-height: 1.35;
    background: var(--col-bg); border-radius: var(--radius-sm);
    padding: .4rem .55rem;
  }

  .extras-panel :global(.repeat-hint) {
    font-size: var(--fs-xs); color: var(--faint); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    margin-top: .2rem; display: block;
  }

  /* Every control in the revealed row (select, number input, both pills)
     must share one explicit height (--repeat-ctrl-h); letting each size
     itself from its own padding/font-size renders them at three
     different heights. .repeat-block's bottom margin keeps this section
     from running straight into Reminder below it. */
  .extras-panel :global(.repeat-block) { --repeat-ctrl-h: 30px; margin-bottom: .5rem; }
  .extras-panel :global(.repeat-row) {
    display: flex; align-items: center; flex-wrap: wrap; gap: .25rem;
    font-size: var(--fs-s); color: var(--muted); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
  }
  /* Widths are tuned to the worst case (Day + Weekdays + Skip, every word
     shown) inside a 375px phone's ~260px modal content width, not the
     ~400px this looks roomy at on desktop. 86px fits only the short
     option words (Day/Week/Month) -- the default "Not repeating"
     truncates to "Not rep…" there, so .compact must apply only once a
     real option is chosen and the row needs the room back. */
  .extras-panel :global(.repeat-select-wrap) { width: 150px; flex-shrink: 0; height: var(--repeat-ctrl-h); }
  /* 74px, not 86px: "Month" (the longest option word) plus the chevron
     only needs about this much -- the extra 12px in the old value read as
     dead air inside the box, not padding, since .cs-value is flex:1 and
     soaks up anything left over between the word and the chevron. */
  .extras-panel :global(.repeat-select-wrap.compact) { width: 74px; }
  .extras-panel :global(.repeat-select-wrap .cs-trigger) {
    height: var(--repeat-ctrl-h); box-sizing: border-box; padding: 0 5px; font-size: var(--fs-s);
  }
  /* CustomSelect's .cs-panel is `left:0;right:0`, i.e. the full width of
     its trigger -- at this trigger's compact 86px that wraps "Not
     repeating" inside the option list. Widening just the panel (not the
     always-visible trigger) keeps the row compact and the dropdown
     readable. */
  .extras-panel :global(.repeat-select-wrap .cs-panel) { width: 150px; right: auto; }
  .extras-panel :global(.repeat-every-text), .extras-panel :global(.repeat-unit-text) { flex-shrink: 0; }
  .extras-panel :global(.repeat-interval-input) {
    width: 30px; height: var(--repeat-ctrl-h); box-sizing: border-box;
    text-align: center; flex-shrink: 0;
    border: 1px solid transparent; border-radius: var(--r-s);
    padding: 0 .15rem; font-size: var(--fs-s); color: var(--text);
    background: var(--field-bg); font-family: inherit;
  }
  .extras-panel :global(.repeat-interval-input:focus) { border-color: var(--accent); outline: none; }
  .extras-panel :global(.repeat-pill) {
    flex-shrink: 0; height: var(--repeat-ctrl-h); box-sizing: border-box;
    display: flex; align-items: center; justify-content: center;
    background: var(--surface); color: var(--muted);
    border: 1px solid var(--border-strong); border-radius: 999px;
    font-size: var(--fs-xs); font-weight: 600; padding: 0 8px; cursor: pointer;
    white-space: nowrap;
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.repeat-pill:hover) { border-color: var(--accent); color: var(--text); }
  .extras-panel :global(.repeat-pill.active) { background: var(--sel-fill); color: var(--text); border-color: transparent; box-shadow: var(--sel-ring); }
  /* Skip is an action, not a state toggle like Weekdays-only -- accent
     outline, not accent fill, so it doesn't read as "currently on" the
     way .active does. */
  .extras-panel :global(.repeat-pill-accent) { border-color: var(--accent); color: var(--accent); }
  .extras-panel :global(.repeat-pill-accent:hover) { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  /* A few extra px between the plain-text sentence and the first pill
     that follows it -- reads as "pill group starts here," instead of the
     row's uniform .25rem making the last word and the first pill blur
     into one run-on cluster. */
  .extras-panel :global(.repeat-every-text + .repeat-pill),
  .extras-panel :global(.repeat-unit-text + .repeat-pill) {
    margin-left: 6px;
  }
  /* Plain information, not an action -- var(--accent) here (matching
     Customize/Skip right next to it) would promise a click that does
     nothing. var(--muted) still reads as emphasized (the 600 weight)
     without the link color. */
  .extras-panel :global(.repeat-next-preview) {
    font-size: var(--fs-xs); color: var(--muted); font-weight: 600;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    margin-top: .35rem; display: block;
  }

  /* flex:0 0 auto -- sizes to its own nowrap text and no further, so it
     leaves no dead space; the picker (flex:1 above) absorbs any leftover
     row width. nowrap keeps the full label ("Remind me on the due date at
     17:00") on one line rather than wrapping to two.
     The display/flex-direction !importants are required: the generic
     `label` rule above sets flex-direction:column and wins per-property
     over this more specific class otherwise. */
  .extras-panel :global(.remind-on-due-row) {
    display: flex !important; flex-direction: row !important; align-items: center;
    gap: .4rem; flex: 0 0 auto; white-space: nowrap;
    font-size: var(--fs-s); color: var(--muted); font-weight: 500;
    text-transform: none; letter-spacing: normal; font-family: 'Hanken Grotesk', sans-serif;
    padding: .3rem .55rem; border-radius: var(--radius-sm);
    background: var(--col-bg); cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.remind-on-due-row:has(input:checked)) { color: var(--text); background: color-mix(in srgb, var(--accent) 12%, var(--col-bg)); }
  .extras-panel :global(.remind-on-due-row:has(input:disabled)) { opacity: .55; cursor: default; }
  /* Drawn like the List view's column boxes, never the browser's own. */
  .extras-panel :global(.remind-on-due-row input[type=checkbox]) {
    appearance: none; -webkit-appearance: none; margin: 0; flex-shrink: 0;
    width: 15px; height: 15px; border-radius: 4px; position: relative; cursor: pointer;
    border: 1.5px solid var(--check-ring); background: color-mix(in srgb, var(--text) 3%, transparent);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.remind-on-due-row:hover input[type=checkbox]:not(:checked):not(:disabled)) { border-color: var(--glass-edge-hover); }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:checked) {
    background: var(--accent); border-color: var(--accent);
    box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 35%, transparent);
  }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]::after) {
    content: ''; position: absolute; left: 3.5px; top: .5px; width: 3.5px; height: 7.5px;
    border: solid var(--on-accent); border-width: 0 1.75px 1.75px 0;
    transform: rotate(45deg) scale(0); transition: transform var(--dur-small) var(--ease-standard);
  }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:checked::after) { transform: rotate(45deg) scale(1); }
  .extras-panel :global(.remind-on-due-row input[type=checkbox]:disabled) { cursor: default; }
  :global(body.high-contrast) .extras-panel :global(.remind-on-due-row input[type=checkbox]) { border-color: var(--text); }
  .extras-panel :global(.reminder-enable-btn) {
    background: none; border: none; padding: 0; cursor: pointer;
    color: var(--accent); font-weight: 600; font-size: inherit;
    text-decoration: underline;
  }
  .extras-title { font-size: var(--fs-m); font-weight: 600; color: var(--muted); }
  .extras-panel :global(.custom-fields) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.custom-field-label) {
    display: flex; flex-direction: column; gap: .22rem;
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .05em;
    text-transform: uppercase; color: var(--faint);
  }
  .extras-panel :global(.custom-field-label input) {
    padding: .38rem .5rem; border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); color: var(--text); font-size: var(--fs-m); font-family: inherit;
    text-transform: none; letter-spacing: normal;
  }
  /* The native number-input spin buttons read as a stray unstyled OS
     control next to the other inputs, so they're hidden; the field stays
     type="number" (numeric keyboard on mobile, no behavior change). */
  /* standard `appearance` alongside the -moz- prefix: the prefixed one
     alone leaves non-Firefox engines on their default rendering. */
  .extras-panel :global(.custom-field-label input[type="number"]) { -moz-appearance: textfield; appearance: textfield; }
  .extras-panel :global(.custom-field-label input[type="number"]::-webkit-outer-spin-button),
  .extras-panel :global(.custom-field-label input[type="number"]::-webkit-inner-spin-button) {
    -webkit-appearance: none; margin: 0;
  }
  .extras-panel :global(.add-field-btn) {
    align-self: flex-start; background: none; border: none; cursor: pointer;
    color: var(--accent); font-size: var(--fs-s); font-weight: 500; padding: .15rem 0;
  }
  .extras-panel :global(.field-label) {
    font-family: var(--mono); font-size: var(--fs-2xs); letter-spacing: .05em;
    text-transform: uppercase; color: var(--faint);
  }
  .extras-panel :global(.tag-suggestions) {
    display: flex; flex-wrap: wrap; gap: 5px; padding: 6px 2px;
  }
  .extras-panel :global(.tag-suggestion) {
    background: var(--col-bg); color: var(--accent); border-radius: 5px;
    font-size: var(--fs-s); font-weight: 500; padding: 2px 9px; cursor: pointer;
    border: 1px solid var(--border); transition: background var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.tag-suggestion:hover) { background: var(--hover); }

  .collapsible-section { display: flex; flex-direction: column; gap: .35rem; }

  .section-toggle {
    display: flex; align-items: center; gap: 8px;
    background: none; border: 1px solid var(--glass-edge); border-radius: var(--r-l);
    cursor: pointer; padding: .55rem .65rem; width: 100%; text-align: left;
    transition: border-color var(--dur-hover) var(--ease-hover);
  }
  .section-toggle:hover { border-color: var(--glass-edge-hover); }
  /* EXTRAS stays put on the left at its own width; the summary claims the
     rest of the row and right-aligns, ending flush with the chevron
     instead of trailing right after the label on the left. */
  .section-toggle .extras-title { flex: 0 0 auto; }
  /* Two pre-balanced lines (formatExtrasSummary splits by rendered length,
     not by the browser's own wrap point), not one long string left to
     wrap wherever it happens to fit -- that regularly left one line
     nearly full and the other a short, ragged trailer. */
  .details-summary {
    font-family: 'Hanken Grotesk', sans-serif; font-size: var(--fs-s);
    text-transform: none; letter-spacing: normal; color: var(--muted);
    flex: 1; display: flex; flex-direction: column; align-items: flex-end;
  }
  .details-summary-line { text-align: right; }
  .section-chevron, .extras-panel :global(.section-chevron) { color: var(--faint); flex-shrink: 0; transition: transform var(--dur-small) var(--ease-standard), color var(--dur-hover) var(--ease-hover); }
  .section-chevron.open, .extras-panel :global(.section-chevron.open) { transform: rotate(90deg); }
  .section-toggle:hover .section-chevron { color: var(--text); }
  .extras-panel :global(.dup-name-hint) { font-size: var(--fs-xs); color: var(--due-soon-ink); margin: 4px 0 0; line-height: 1.3; }

  /* The same lined rows as the fields above; a row opens in place. */
  .extras-panel {
    display: flex; flex-direction: column;
    border-top: 1px solid var(--line); border-bottom: 1px solid var(--line);
  }
  .extras-panel :global(.extra-block + .extra-block) {
    background-image: linear-gradient(var(--line), var(--line)); background-size: 100% 1px; background-position: 0 0; background-repeat: no-repeat;
  }
  .extras-panel :global(.extra-block-toggle) {
    display: flex; align-items: center; gap: 10px; width: 100%;
    background: none; border: none; cursor: pointer; text-align: left;
    min-height: 44px; padding: 0; color: var(--text);
  }
  .extras-panel :global(.xb-ic) { display: flex; width: 16px; justify-content: center; color: var(--faint); flex-shrink: 0; }
  .extras-panel :global(.extra-block-toggle .field-label) {
    font-family: inherit; font-size: var(--fs-m); letter-spacing: 0; text-transform: none; color: var(--text); font-weight: 500;
  }
  .extras-panel :global(.extra-block-body) { padding-left: 26px; }
  .extras-panel :global(.extra-block-toggle .field-label) { flex: 1; }
  .extras-panel :global(.extra-block-body) { display: flex; flex-direction: column; gap: .3rem; padding-bottom: .5rem; }

  .extras-panel :global(.related-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.related-row) { display: flex; align-items: center; gap: 7px; }
  /* A long title wraps and a long project name is cut, so the × stays in the window. */
  .extras-panel :global(.related-title) { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-m); color: var(--text); }
  .extras-panel :global(.related-title-link) {
    background: none; border: none; padding: 0; text-align: left;
    cursor: pointer; font-family: inherit;
  }
  .extras-panel :global(.related-title-link:hover) { color: var(--accent); text-decoration: underline; }
  .extras-panel :global(.related-proj) {
    font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); white-space: nowrap;
    max-width: 40%; overflow: hidden; text-overflow: ellipsis;
  }
  .extras-panel :global(.related-deleted .related-title) { color: var(--faint); font-style: italic; }

  /* A blocker's done/not-done pill, and the count's tint while one still
     blocks. */
  .extras-panel :global(.blocked-status) {
    font-size: var(--fs-xs); font-weight: 700; white-space: nowrap;
    padding: 1px 7px; border-radius: 999px;
    color: color-mix(in srgb, var(--danger) 82%, var(--text)); background: color-mix(in srgb, var(--danger) 14%, transparent);
  }
  .extras-panel :global(.blocked-status-done) { color: var(--success-ink); background: color-mix(in srgb, var(--success) 14%, transparent); }
  .extras-panel :global(.blocked-badge-active) { color: var(--danger); }

  .extras-panel :global(.checklist-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.checklist-progress) { color: var(--faint); font-weight: 500; margin-left: 6px; }
  .extras-panel :global(.checklist-row) { display: flex; align-items: center; gap: 7px; }
  .extras-panel :global(.checklist-check) {
    flex-shrink: 0; width: 17px; height: 17px; border-radius: 50%;
    border: 1.5px solid var(--check-ring); background: var(--surface);
    display: flex; align-items: center; justify-content: center;
    font-size: var(--fs-xs); color: var(--on-accent); cursor: pointer; padding: 0;
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.checklist-check.done) { background: var(--accent); border-color: var(--accent); animation: check-pop var(--dur-small) var(--ease-standard); }
  @keyframes check-pop { from { transform: scale(.7); } to { transform: scale(1); } }
  .extras-panel :global(.checklist-text) { flex: 1; font-size: var(--fs-m); color: var(--text); transition: color var(--dur-hover) var(--ease-hover); }
  .extras-panel :global(.checklist-text.done) { color: var(--faint); text-decoration: line-through; }
  /* 24x24 hit box, not a 24px glyph: the x keeps its size and the row keeps
     its height. Below 24 this fails WCAG 2.2's minimum target size (2.5.8),
     and the same button removes a checklist item, a link, and an attachment
     -- that last one deletes the file permanently. */
  .extras-panel :global(.checklist-remove) {
    flex-shrink: 0; cursor: pointer; font-size: var(--fs-l); line-height: 1;
    color: var(--faint); background: none; border: none; padding: 0;
    display: inline-flex; align-items: center; justify-content: center;
    width: 24px; height: 24px; margin: -4px -2px;
    transition: color var(--dur-hover) var(--ease-hover);
  }
  /* Quiet until its row is pointed at, but never hidden: touch has no hover. */
  .extras-panel :global(:hover > .checklist-remove), .extras-panel :global(.checklist-remove:focus-visible) { color: var(--muted); }
  .extras-panel :global(.checklist-remove:hover) { color: var(--danger); }
  .extras-panel :global(.checklist-input) {
    border: 1px solid transparent; border-radius: var(--radius-sm);
    background: var(--field-bg); outline: none;
    font-size: var(--fs-m); color: var(--text); padding: .35rem .5rem;
  }
  .extras-panel :global(.checklist-input:focus) { border-color: var(--accent); }
  .extras-panel :global(.checklist-input::placeholder) { color: var(--faint); }

  /* File attachments */
  .extras-panel :global(.attachments-field) { display: flex; flex-direction: column; gap: .3rem; }
  .extras-panel :global(.attachment-row) { display: flex; align-items: center; gap: 7px; }
  .extras-panel :global(.attachment-open) {
    flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0;
    background: none; border: none; padding: .2rem 0; text-align: left; cursor: pointer;
    font-family: inherit; color: var(--text); border-radius: var(--r-s);
  }
  .extras-panel :global(.attachment-open:hover .attachment-name) { color: var(--accent); text-decoration: underline; }
  .extras-panel :global(.attachment-act) {
    flex-shrink: 0; cursor: pointer; color: var(--faint); background: none; border: 1px solid transparent;
    padding: 0; width: 26px; height: 26px; border-radius: var(--r-s);
    display: inline-flex; align-items: center; justify-content: center;
    transition: color var(--dur-hover) var(--ease-hover), background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .extras-panel :global(.attachment-row:hover .attachment-act), .extras-panel :global(.attachment-act:focus-visible) { color: var(--muted); }
  .extras-panel :global(.attachment-act:hover) { color: var(--text); background: var(--hover); border-color: var(--glass-edge); }
  .extras-panel :global(.attachment-thumb) {
    width: 36px; height: 36px; border-radius: 7px; object-fit: cover;
    flex-shrink: 0; border: 1px solid var(--border);
  }
  .extras-panel :global(.attachment-file-icon) {
    width: 36px; height: 36px; border-radius: 7px; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    background: var(--surface); border: 1px solid var(--border); color: var(--faint);
  }
  .extras-panel :global(.attachment-name) { flex: 1; font-size: var(--fs-m); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .extras-panel :global(.attachment-size) {
    font-family: var(--mono); font-size: var(--fs-xs); color: var(--faint); flex-shrink: 0;
  }
  .extras-panel :global(.attach-file-btn) {
    align-self: flex-start; font-size: var(--fs-m); color: var(--accent); cursor: pointer;
    padding: .3rem .2rem; border-radius: var(--r-s); transition: background var(--dur-hover) var(--ease-hover);
    background: none; border: none; font-family: inherit;
  }
  .extras-panel :global(.attach-file-btn:hover) { background: var(--hover); }
  .extras-panel :global(.attach-file-btn:disabled) { color: var(--faint); cursor: default; }
</style>
