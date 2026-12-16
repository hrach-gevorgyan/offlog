<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import { PRIORITY_COLOR } from '../../constants';
  import { dateFromToday } from '../../shared/taskHelpers';
  import { today } from '../../today';
  import CalendarPicker from '../CalendarPicker.svelte';
  import TagsField from './TagsField.svelte';

  // Due date, priority and tags. Rows show values, not labels; each still
  // names itself for screen readers.
  interface Props {
    due_date: string;
    /** The picker works in strings; CardDetail turns it back into 1|2|3. */
    priorityStr: string;
    tags: string[];
    allTags: string[];
    projectTags: string[];
  }

  let { due_date = $bindable(), priorityStr = $bindable(), tags = $bindable(), allTags, projectTags }: Props = $props();

  const DUE_SHORTCUTS: { label: string; days: number; months?: number }[] = [
    { label: 'Today', days: 0 },
    { label: 'Tomorrow', days: 1 },
    { label: '1 week', days: 7 },
    { label: '1 month', days: 0, months: 1 },
  ];
  const priorityOptions = [
    { value: '1', label: 'Low', dotColor: PRIORITY_COLOR[1] },
    { value: '2', label: 'Medium', dotColor: PRIORITY_COLOR[2] },
    { value: '3', label: 'High', dotColor: PRIORITY_COLOR[3] },
  ];

  let tagsField = $state<ReturnType<typeof TagsField>>();
  /** Adds the tag typed but not entered yet; the editor's save calls it. */
  export async function addTag() { await tagsField?.addTag(); }
</script>

<div class="rows">
  <div class="row">
    <span class="sr">Due date</span>
    <!-- Picker and shortcut pills share one row; the picker keeps a
         fixed-ish width so the pills have real room next to it. -->
    <div class="due-date-row">
      <CalendarPicker value={due_date} shortcuts={false} onchange={(v) => due_date = v} />
      <div class="due-shortcuts">
        {#each DUE_SHORTCUTS as s}
          <button
            type="button"
            class="due-shortcut"
            class:active={due_date === dateFromToday(s.days, s.months, $today)}
            aria-pressed={due_date === dateFromToday(s.days, s.months, $today)}
            onclick={() => due_date = dateFromToday(s.days, s.months)}
          >{s.label}</button>
        {/each}
      </div>
    </div>
  </div>
  <div class="row">
    <span class="row-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.flag}</svg></span>
    <div class="prio-seg" role="group" aria-label="Priority">
      {#each priorityOptions as o (o.value)}
        <button type="button" class="prio-opt" class:on={priorityStr === o.value} aria-pressed={priorityStr === o.value} onclick={() => priorityStr = o.value}><i style:background={o.dotColor}></i>{o.label}</button>
      {/each}
    </div>
  </div>
  <div class="row row-tags">
    <span class="row-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.tag}</svg></span>
    <TagsField bind:this={tagsField} bind:tags {allTags} {projectTags} />
  </div>
</div>

<style>
  /* Copied from CardDetail, not shared through :global: a :global() element
     selector would also reach nested components' buttons. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
  /* Same gap as fields-row's Status/Priority pair (.5rem). The field is
     wider than before -- 150px only left the shortcuts a narrower share
     than 4 pills need, which pushed "1 month" into a horizontal-scroll
     clip the first time this was tried as a strict two-column grid. */
  .due-date-row { display: flex; align-items: center; gap: .5rem; }
  .due-date-row :global(.cal-field) { flex: 0 0 auto; width: 162px; }
  /* Packed tight and pushed to the row's own right edge -- the same right
     edge Priority's field ends at -- rather than left-packed with the
     dead space landing after "1 month" where the eye reads it as a
     mistake, not a stopping point. */
  /* The block padding gives the selected chip's glow room inside the scroll clip. */
  .due-shortcuts { display: flex; gap: 6px; flex-wrap: nowrap; margin-left: auto; overflow-x: auto; min-width: 0; padding: 10px; margin-block: -10px; margin-right: -10px; scrollbar-width: none; }
  .due-shortcuts::-webkit-scrollbar { display: none; }
  @media (max-width: 480px) {
    .due-date-row { flex-direction: column; align-items: stretch; }
    .due-date-row :global(.cal-field) { width: 100%; }
    .due-shortcuts { margin-left: 0; }
  }
  .due-shortcut {
    background: none; color: var(--muted); border: 0;
    border-radius: 999px; font-size: var(--fs-s); font-weight: 600; letter-spacing: normal;
    text-transform: none; font-family: 'Hanken Grotesk', sans-serif;
    height: 28px; padding: 0 10px; cursor: pointer; transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
    white-space: nowrap; flex-shrink: 0;
  }
  .due-shortcut:hover { background: var(--rail-hover); color: var(--text); }
  .due-shortcut.active { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }
  .rows { border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
  .row { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 0; }
  .row + .row { background-image: linear-gradient(var(--line), var(--line)); background-size: 100% 1px; background-position: 0 0; background-repeat: no-repeat; }
  .row-tags { align-items: flex-start; }
  .row-tags .row-ic { margin-top: 9px; }
  .rows :global(.tags-input-row) { padding: 2px 0 0; min-height: 0; }
  .row-ic { display: flex; width: 16px; justify-content: center; color: var(--faint); flex-shrink: 0; }
  .rows :global(.cs-trigger), .rows :global(.cal-trigger), .rows :global(.tags-input-row) { background: transparent; }
  /* Priority: three small pills, only as wide as their words. */
  .prio-seg { display: flex; gap: 4px; }
  .prio-opt {
    display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 0; border-radius: 999px;
    background: none; cursor: pointer; font: inherit; font-size: var(--fs-s); font-weight: 600; color: var(--muted);
    transition: background var(--dur-hover) var(--ease-hover), color var(--dur-hover) var(--ease-hover);
  }
  .prio-opt i { width: 7px; height: 7px; border-radius: 50%; display: block; }
  .prio-opt:hover { background: var(--rail-hover); color: var(--text); }
  .prio-opt.on, .prio-opt.on:hover { background: var(--surface); color: var(--text); box-shadow: var(--sel-ring); }
  /* The fill and glow barely show under High contrast and vanish under
     Windows contrast themes, so the selected pill also gets an outline. */
  :global(body.high-contrast) .prio-opt.on { outline: 2px solid var(--text); outline-offset: -2px; }
  @media (forced-colors: active) { .prio-opt.on { outline: 2px solid Highlight; outline-offset: -2px; } }
  /* The date picker's own icon sits in the icon column, like the rows below. */
  .rows :global(.cal-trigger) { padding-left: 0; }
  .rows .due-date-row { flex: 1; min-width: 0; }
  .rows .due-date-row :global(.cal-field) { width: 128px; }
  .rows .due-shortcuts { gap: 4px; }
</style>
