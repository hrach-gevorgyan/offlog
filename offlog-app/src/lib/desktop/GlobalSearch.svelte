<script lang="ts">
  import { watch } from '../watch.svelte';
  import { onDestroy, onMount, tick } from 'svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, searchIn, searchOut, exitMs } from '../motion';
  import { searchAllTasks, searchProjectNotes, type TaskSearchMatch } from '../db';
  import { projects } from '../store';
  import type { TaskDoc, ProjectDoc } from '../types';
  import type { Command } from './commands';
  import { PRIORITY_LABEL, SEARCH_RESULT_LIMIT, searchCapNote } from '../constants';
  import { ICON } from '../shared/iconPaths';
  import { closeOnBack, discardTop, isTopLayer } from '../modalStack';
  import { panelOpened } from './openPanels';
  import { trapFocus } from '../focusTrap';
  import { localDateStr, escapeHtml, snippetAround, fmtDay, dayOf } from '../utils';
  import { showError } from '../store';
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  // The input exists only once the gate opens.
  onMount(async () => { __introReady = true; await tick(); inputEl?.focus(); });

  interface Props {
    commands?: Command[];
    onopen?: (detail: { task: TaskDoc; project: ProjectDoc }) => void;
    onnotes?: (detail: string) => void;
    onclose?: () => void;
    onclosing?: () => void;
  }

  let { commands = [], onopen, onnotes, onclose, onclosing }: Props = $props();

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
  onDestroy(panelOpened()); // over a task already open
  const requestClose = closeOnBack(() => {
    __introReady = false;
    onclosing?.();
    setTimeout(() => onclose?.(), exitMs.medium);
  });

  let query = $state('');
  let results = $state.raw<(TaskDoc & { project_name: string; matchedIn: TaskSearchMatch })[]>([]);
  // Only the first SEARCH_RESULT_LIMIT ranked matches are rows; the keyboard
  // index runs over these, never the hidden rest.
  let shown = $derived(results.slice(0, SEARCH_RESULT_LIMIT));
  let notes = $state.raw<{ project: ProjectDoc; body: string }[]>([]);
  let searching = $state(false);
  let inputEl = $state<HTMLInputElement>()!;
  let selectedIdx = $state(0);

  // Plain substring matching, same as searchAllTasks() in db.ts — no fuzzy
  // library, so command and task matching stay consistent.
  let matchingCommands = $derived(query.trim()
    ? commands.filter(c => (c.label + ' ' + c.keywords).toLowerCase().includes(query.trim().toLowerCase()))
    : commands.filter(c => !c.onlyWhenSearched));
  // Commands, task results and project notes share one keyboard-navigable
  // index, in that order.
  let combinedLength = $derived(matchingCommands.length + shown.length + notes.length);

  // The rows answer the text they were found for. An Enter before the rows
  // for the current text arrive waits for them, and an older search that
  // answers late is dropped.
  let resultsFor = '';
  let enterWaiting = false;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  watch(() => query, () => {
    clearTimeout(debounce);
    enterWaiting = false;
    if (query.trim().length >= 1) {
      searching = true;
      const q = query;
      debounce = setTimeout(async () => {
        try {
          // Not destructured into the two: Svelte then counts them as read here
          // and runs the search again on every result.
          const [r, n] = await Promise.all([searchAllTasks(q), searchProjectNotes(q)]);
          if (q !== query) return;
          results = r; notes = n; resultsFor = q;
          selectedIdx = 0;
        } catch {
          if (q !== query) return;
          results = []; notes = []; resultsFor = q;
          showError('Could not search. Please try again.');
        } finally {
          if (q === query) searching = false;
        }
        if (enterWaiting) { enterWaiting = false; if (combinedLength > 0) selectAt(selectedIdx); }
      }, 180);
    } else {
      results = []; notes = []; resultsFor = '';
      selectedIdx = 0;
      searching = false;
    }
  });

  function openResult(r: TaskDoc & { project_name: string }) {
    const proj = $projects.find(p => p._id === r.project_id);
    if (!proj) return;
    // discardTop(), not requestClose(): this panel is immediately replaced
    // by the task's CardDetail rather than dismissed. requestClose()'s real
    // history.back() would race the CardDetail's own pushState — see
    // modalStack.ts's discardTop().
    discardTop();
    onopen?.({ task: r, project: proj });
  }

  // The notes panel is not an overlay, so this is a real close.
  function openNotes(projectId: string) {
    requestClose();
    onnotes?.(projectId);
  }

  function runCommand(c: Command) {
    // Commands that open another closeOnBack()-tracked overlay
    // (QuickAdd/Settings/History/Recycle bin) must use discardTop() — same
    // reasoning as openResult() above. Everything else (navigation,
    // toggles, Sync Now) opens nothing and needs a real close.
    //
    // discardTop() alone isn't enough here: it only does the stack/history
    // bookkeeping. openResult() relies on App.svelte's onopen handler to
    // clear showSearch, but commands carry no such payload, so 'close' must
    // be dispatched explicitly or the palette stays mounted over the
    // overlay it just opened.
    if (c.opensOverlay) { discardTop(); onclose?.(); }
    else requestClose();
    c.run();
  }

  function selectAt(i: number) {
    if (i < matchingCommands.length) runCommand(matchingCommands[i]);
    else if (shown[i - matchingCommands.length]) openResult(shown[i - matchingCommands.length]);
    else {
      const n = notes[i - matchingCommands.length - shown.length];
      if (n) openNotes(n.project._id);
    }
  }

  let resultsEl = $state<HTMLDivElement>()!;
  async function moveSelection(next: number) {
    selectedIdx = next;
    await tick();
    resultsEl?.querySelector('.result-row.selected')?.scrollIntoView({ block: 'nearest' });
  }

  // Window-level so Escape closes the palette wherever focus is.
  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented && isTopLayer(requestClose)) requestClose();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(Math.min(selectedIdx + 1, combinedLength - 1)); }
    if (e.key === 'ArrowUp')   { e.preventDefault(); moveSelection(Math.max(selectedIdx - 1, 0)); }
    if (e.key !== 'Enter') return;
    // A command row is already current; a task or note row may be stale.
    if (query.trim() && resultsFor !== query && selectedIdx >= matchingCommands.length) { enterWaiting = true; return; }
    if (combinedLength > 0) selectAt(selectedIdx);
  }

  // Referenced by the input's aria-activedescendant so a screen reader
  // announces which row arrow keys have moved to — role="option" rows alone
  // only expose aria-selected, which nothing reads without this pointer.
  let activeDescendantId = $derived(combinedLength > 0 ? `search-option-${selectedIdx}` : undefined);

  // r.title is sync-derived, untrusted data (can arrive from another
  // device) and this string is rendered via {@html}, so every piece is
  // HTML-escaped. Match against the RAW text and escape each piece after
  // splitting: matching against escaped text lets a query hit inside an
  // entity ("amp" in "&amp;") and break it.
  function highlight(text: string, q: string): string {
    if (!q.trim()) return escapeHtml(text);
    const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    // split() with one capturing group puts the matches at odd indices.
    return text.split(re).map((part, i) => i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)).join('');
  }

  const today = localDateStr(new Date());

  // Only for matches that would otherwise be invisible in the row: the
  // title is already highlighted and tags get their own row (result-tags),
  // so neither needs a hint.
  // Where the hit is when the title doesn't say: the text around it.
  function hit(r: (typeof results)[number], q: string): [string, string, string] | null {
    const text = r.matchedIn === 'body' ? r.body
      : r.matchedIn === 'checklist' ? r.checklist?.find(i => i.text.toLowerCase().includes(q))?.text
      : r.matchedIn === 'attachments' ? r.attachments?.find(a => a.filename.toLowerCase().includes(q))?.filename : undefined;
    return text ? snippetAround(text, q) : null;
  }
</script>

<svelte:window onkeydown={onWindowKeydown}/>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
{#if __introReady}
<div class="scrim" onclick={() => requestClose()} in:fade={scrimIn} out:fade={scrimOut}></div>

<div class="search-panel" role="dialog" aria-modal="true" aria-label="Search" use:trapFocus in:searchIn out:searchOut>
  <div class="search-bar">
    <svg class="search-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
      <circle cx="6.5" cy="6.5" r="4.5"/><line x1="10.5" y1="10.5" x2="14" y2="14"/>
    </svg>
    <input
      bind:this={inputEl}
      bind:value={query}
      class="search-input"
      placeholder="Search tasks or run a command…"
      role="combobox"
      aria-expanded={combinedLength > 0}
      aria-controls="search-results-listbox"
      aria-activedescendant={activeDescendantId}
      onkeydown={onKey}
    />
    {#if query}
      <button class="clear-btn" onclick={() => { query = ''; inputEl.focus(); }} aria-label="Clear search">✕</button>
    {/if}
  </div>

  <!-- Keyboard interaction (arrows + Enter) is handled by the search input
       above, listbox-style — rows themselves are mouse targets only.
       Commands and task results share one combined index (commands first)
       so arrow keys move through both as a single list. -->
  <div class="results" role="listbox" aria-label="Commands and search results" id="search-results-listbox" bind:this={resultsEl}>
    {#if matchingCommands.length > 0}
      <div class="section-label">Commands</div>
      {#each matchingCommands as c, i (c.id)}
        <div
          class="result-row"
          id="search-option-{i}"
          role="option"
          aria-selected={i === selectedIdx}
          tabindex="-1"
          class:selected={i === selectedIdx}
          onclick={() => runCommand(c)}
          onmouseenter={() => selectedIdx = i}
        >
          <span class="cmd-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON[c.icon]}</svg></span>
          <div class="result-body">
            <span class="result-title">{@html highlight(c.label, query)}</span>
          </div>
        </div>
      {/each}
    {/if}

    {#if shown.length > 0}
      {#if matchingCommands.length > 0}<div class="section-label">Tasks</div>{/if}
      {#each shown as r, ri (r._id)}
        {@const i = matchingCommands.length + ri}
        {@const sn = hit(r, query.trim().toLowerCase())}
        <div
          class="result-row"
          id="search-option-{i}"
          role="option"
          aria-selected={i === selectedIdx}
          tabindex="-1"
          class:selected={i === selectedIdx}
          onclick={() => openResult(r)}
          onmouseenter={() => selectedIdx = i}
        >
          <span class="task-dot" aria-hidden="true"></span>
          <div class="result-body">
            <span class="result-title">{@html highlight(r.title, query)}</span>
            {#if r.tags?.length}
              <span class="result-tags">{r.tags.join(' · ')}</span>
            {/if}
            {#if sn}<span class="result-match-hint">{sn[0]}<mark>{sn[1]}</mark>{sn[2]}</span>{/if}
          </div>
          <div class="result-meta">
            <span class="result-proj">{#if r.archived}<span class="result-archived">Archived · </span>{/if}{r.project_name}{#if r.priority >= 2}<span class="result-prio" class:high={r.priority === 3}>{' · '}{PRIORITY_LABEL[r.priority]}</span>{/if}</span>
            {#if r.due_date}
              <span class="result-due" class:overdue={r.due_date < today}>{fmtDay(dayOf(r.due_date))}</span>
            {/if}
          </div>
        </div>
      {/each}
      {#if results.length > shown.length}<div class="cap-note">{searchCapNote(results.length)}</div>{/if}
    {/if}

    {#if notes.length > 0}
      <div class="section-label">Project notes</div>
      {#each notes as n, ni (n.project._id)}
        {@const i = matchingCommands.length + shown.length + ni}
        {@const sn = snippetAround(n.body, query.trim().toLowerCase())}
        <div
          class="result-row"
          id="search-option-{i}"
          role="option"
          aria-selected={i === selectedIdx}
          tabindex="-1"
          class:selected={i === selectedIdx}
          onclick={() => openNotes(n.project._id)}
          onmouseenter={() => selectedIdx = i}
        >
          <span class="cmd-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.note}</svg></span>
          <div class="result-body">
            <span class="result-title">{n.project.name}</span>
            {#if sn}<span class="result-match-hint">{sn[0]}<mark>{sn[1]}</mark>{sn[2]}</span>{/if}
          </div>
        </div>
      {/each}
    {/if}

    {#if searching}
      <div class="hint"><span class="spinner"></span>Searching…</div>
    {:else if query.trim() && combinedLength === 0}
      <div class="hint hint-empty">No results for "{query}"</div>
    {/if}
  </div>

  <!-- Outside the list: a listbox holds only its rows. -->
  <div class="sr-only" role="status">{query.trim() && !searching ? combinedLength ? `${combinedLength} ${combinedLength === 1 ? 'result' : 'results'}` : 'No results' : ''}</div>

  <div class="footer">
    <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
    <span><kbd>↵</kbd> open</span>
    <span><kbd>Esc</kbd> close</span>
  </div>
</div>
{/if}

<style>
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  /* .scrim is defined globally in app.css */

  .search-panel {
    position: fixed; top: 15vh; left: 50%; transform: translateX(-50%);
    width: min(580px, 95vw); z-index: 401;
    background: var(--surface); border: 1px solid var(--glass-edge);
    border-radius: var(--r-xl); box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-3);
    display: flex; flex-direction: column; overflow: hidden;
  }

  .search-bar {
    display: flex; align-items: center; gap: 10px;
    padding: 16px 18px 14px; border-bottom: 1px solid var(--line); margin-bottom: 4px;
  }
  .search-icon { color: var(--faint); flex-shrink: 0; }
  .search-input {
    flex: 1; border: none; background: none; outline: none;
    font-size: var(--fs-xl); color: var(--text); font-family: inherit;
  }
  .search-input::placeholder { color: var(--faint); }
  .clear-btn {
    background: none; border: none; cursor: pointer;
    color: var(--faint); font-size: var(--fs-m); padding: 2px 5px;
    border-radius: 4px; transition: color var(--dur-hover) var(--ease-hover);
  }
  .clear-btn:hover { color: var(--text); }

  .results { max-height: 55vh; overflow-y: auto; padding: 0 6px 6px; }

  .section-label { padding: 10px 12px 4px; font-size: var(--fs-xs); font-weight: 600; color: var(--faint); }

  .cmd-icon {
    width: 16px; flex-shrink: 0; display: flex; justify-content: center; color: var(--faint);
  }

  .result-row {
    display: flex; align-items: center; gap: 12px;
    padding: 9px 12px; cursor: pointer;
    border-radius: var(--r-m); transition: background var(--dur-hover) var(--ease-hover), box-shadow var(--dur-hover) var(--ease-hover);
  }
  .result-row.selected { background: var(--sel-fill); box-shadow: var(--sel-ring); }
  .result-row.selected .cmd-icon { color: var(--text); }

  /* A task reads as the open done-circle it has everywhere else. */
  .task-dot { width: 14px; height: 14px; border-radius: 50%; border: 1.5px solid var(--border-strong); flex-shrink: 0; margin: 0 1px; }

  .result-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .result-title { font-size: var(--fs-m); font-weight: 500; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .result-match-hint mark, .result-title :global(mark) { background: color-mix(in srgb, var(--accent) 25%, transparent); color: var(--text); border-radius: 2px; padding: 0 1px; }
  .result-tags { font-size: var(--fs-xs); color: var(--faint); }
  .result-match-hint { font-size: var(--fs-xs); color: var(--faint); font-style: italic; }

  .result-archived { color: var(--muted); }
  .result-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex-shrink: 0; }
  .result-proj { font-size: var(--fs-xs); color: var(--faint); white-space: nowrap; }
  .result-prio { color: var(--muted); }
  .result-prio.high { color: var(--danger); }
  /* --faint misses 4.5:1 on the selected fill in dark mode. */
  .result-row.selected .result-proj, .result-row.selected .result-tags { color: var(--muted); }
  .result-due { font-size: var(--fs-xs); color: var(--muted); }
  .result-due.overdue { color: var(--danger); }

  .cap-note { padding: 8px 12px 4px; font-size: var(--fs-xs); color: var(--muted); }

  .hint { display: flex; align-items: center; justify-content: center; gap: 9px; padding: 24px 16px; text-align: center; color: var(--faint); font-size: var(--fs-m); }
  /* Styled as a terminal empty state, matching every other view's, so it
     doesn't read as search still being in progress. */
  .hint-empty { font-size: var(--fs-l); color: var(--muted); padding: 32px 16px; }

  .footer {
    display: flex; gap: 16px; padding: 10px 18px; border-top: 1px solid var(--line);
    font-size: var(--fs-xs); color: var(--muted);
  }
  .footer kbd {
    font: inherit; font-size: var(--fs-2xs); font-weight: 600; color: var(--muted);
    background: none; border: 1px solid var(--glass-edge); border-radius: 6px;
    padding: 1px 5px; margin-right: 3px; min-width: 1.2em; display: inline-block; text-align: center;
  }
</style>
