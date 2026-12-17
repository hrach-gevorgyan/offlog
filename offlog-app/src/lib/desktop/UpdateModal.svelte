<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../motion';
  import { trapFocus } from '../focusTrap';
  import { updateState, showUpdateModal, downloadUpdate, installUpdate } from './updateChecker';
  import { escapeHtml } from '../utils';
  import { MARK_PATHS } from '../shared/mark';

  // Desktop-only (App.svelte mounts it behind isTauri()). Renders
  // whichever phase updateChecker.ts's state machine is in: 'available',
  // 'downloading', 'ready', 'installing' or 'error'. Closing via Escape/scrim/Later
  // only hides the modal — it never cancels an in-flight or completed
  // download; the next open picks up wherever the state machine is.
  function close() { showUpdateModal.set(false); }

  // Mounted for the whole session: while hidden it must leave Escape alone,
  // or every other overlay's handler sees a defaultPrevented key and stays open.
  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && $showUpdateModal) { e.preventDefault(); close(); }
  }

  // Minimal renderer for the restricted Markdown subset release-notes.md
  // is allowed to use: `### Heading` and `- bullet` lines, nothing else.
  // Every piece of text is escaped because the result goes through
  // {@html}.
  //
  // Both bullets and paragraphs soft-wrap across several source lines, and
  // Markdown treats a following non-blank line as a continuation. So a run
  // of consecutive non-blank lines is ONE <li> or ONE <p>, joined by
  // spaces -- emitting a block per source line splits a wrapped sentence
  // into fragments. Only a blank line, a heading or a new bullet ends the
  // block that is open.
  function renderNotes(body: string): string {
    const lines = body.split('\n');
    let html = '';
    let inList = false;
    let lastLiText = '';
    let lastPText = '';
    const flushLi = () => { if (lastLiText) { html += `<li>${lastLiText}</li>`; lastLiText = ''; } };
    const closeList = () => { if (inList) { flushLi(); html += '</ul>'; inList = false; } };
    const flushP = () => { if (lastPText) { html += `<p>${lastPText}</p>`; lastPText = ''; } };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { closeList(); flushP(); continue; }
      const heading = line.match(/^###\s+(.*)/);
      if (heading) { closeList(); flushP(); html += `<p class="notes-heading">${escapeHtml(heading[1])}</p>`; continue; }
      const bullet = line.match(/^[-*]\s+(.*)/);
      if (bullet) {
        flushP();
        flushLi();
        if (!inList) { html += '<ul>'; inList = true; }
        lastLiText = escapeHtml(bullet[1]);
        continue;
      }
      if (inList) { lastLiText += ' ' + escapeHtml(line); continue; }
      lastPText += (lastPText ? ' ' : '') + escapeHtml(line);
    }
    closeList();
    flushP();
    return html;
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#if $showUpdateModal}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="update-scrim" onclick={(e) => { if (e.target === e.currentTarget) close(); }} in:fade={scrimIn} out:fade={scrimOut}></div>
  <div class="update-panel" role="dialog" aria-modal="true" aria-label="Offlog update" use:trapFocus in:dialogIn out:dialogOut>
    {#if $updateState.phase === 'available'}
      <div class="update-head"><svg class="update-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="update-title">Offlog {$updateState.version} is available</p></div>
      {#if $updateState.body}
        <div class="update-notes">{@html renderNotes($updateState.body)}</div>
      {/if}
      <div class="update-actions">
        <button class="later-btn" onclick={close}>Later</button>
        <button class="primary-btn" onclick={downloadUpdate}>Update</button>
      </div>
    {:else if $updateState.phase === 'downloading'}
      <div class="update-head"><svg class="update-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="update-title" role="status">Downloading {$updateState.version}…</p></div>
      <div class="progress">
        <div class="progress-track" role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={$updateState.progress ?? 0}>
          <div class="progress-fill" style="width: {$updateState.progress ?? 0}%"></div>
        </div>
        <p class="update-hint">{$updateState.progress ?? 0}%</p>
      </div>
    {:else if $updateState.phase === 'ready'}
      <div class="update-head"><svg class="update-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="update-title" role="status">Offlog {$updateState.version} is downloaded</p></div>
      <p class="update-hint">Restart now to install it, or keep working — it'll still be ready to install next time you check.</p>
      <div class="update-actions">
        <button class="later-btn" onclick={close}>Later</button>
        <button class="primary-btn" onclick={installUpdate}>Restart to install</button>
      </div>
    {:else if $updateState.phase === 'installing'}
      <div class="update-head"><svg class="update-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="update-title" role="status">Restarting to install {$updateState.version}…</p></div>
    {:else if $updateState.phase === 'error'}
      <div class="update-head"><svg class="update-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="update-title">Offlog was not updated</p></div>
      <p class="update-hint" role="alert">{$updateState.error}</p>
      <div class="update-actions">
        <button class={$updateState.retry ? 'later-btn' : 'primary-btn'} onclick={close}>Close</button>
        {#if $updateState.retry}<button class="primary-btn" onclick={downloadUpdate}>Try again</button>{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .update-scrim {
    position: fixed; inset: 0; background: rgba(0,0,0,.45);
    z-index: 700;
  }
  .update-panel {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);
    z-index: 701; width: min(420px, 90vw);
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--r-xl);
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-3);
    padding: 24px;
  }
  /* The same head in every phase, so the window reads as one thing changing
     state rather than a new dialog each time. */
  .update-head { display: flex; align-items: center; gap: 14px; margin: 0 0 18px; }
  .update-mark { width: 34px; height: 34px; flex-shrink: 0; fill: var(--accent); }
  .update-title { margin: 0; font-size: var(--fs-l); font-weight: 600; color: var(--text); }
  /* Notes sit on the panel itself under a hairline, not in a box of their
     own; the fade at the foot says the list scrolls. */
  .update-notes {
    margin: 0 0 4px; padding: 14px 0 18px; max-height: 220px; overflow-y: auto;
    border-top: 1px solid var(--line);
    font-size: var(--fs-s); line-height: 1.55; color: var(--muted);
    mask-image: linear-gradient(to bottom, #000 calc(100% - 18px), transparent);
  }
  .update-notes :global(p) { margin: 0 0 .5rem; }
  .update-notes :global(p:last-child) { margin-bottom: 0; }
  .update-notes :global(.notes-heading) {
    margin: 14px 0 6px; font-family: var(--mono); font-size: var(--fs-2xs); font-weight: 600;
    letter-spacing: .08em; text-transform: uppercase; color: var(--faint);
  }
  .update-notes :global(.notes-heading:first-child) { margin-top: 0; }
  .update-notes :global(ul) { margin: 0 0 .5rem; padding: 0; list-style: none; }
  .update-notes :global(ul:last-child) { margin-bottom: 0; }
  .update-notes :global(li) { position: relative; margin-bottom: .35rem; padding-left: 16px; color: var(--text); }
  .update-notes :global(li::before) {
    content: ''; position: absolute; left: 2px; top: .6em; width: 5px; height: 5px; border-radius: 50%;
    background: var(--faint);
  }
  .update-notes :global(li:last-child) { margin-bottom: 0; }
  .update-hint { margin: 0 0 4px; font-size: var(--fs-s); color: var(--muted); line-height: 1.5; }
  .progress { display: flex; align-items: center; gap: 12px; }
  .progress .update-hint { margin: 0; min-width: 3ch; text-align: right; font-variant-numeric: tabular-nums; }
  .progress-track { flex: 1; height: 6px; border-radius: 3px; background: var(--col-bg); overflow: hidden; }
  .progress-fill {
    height: 100%; border-radius: 3px; background: var(--accent);
    box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 55%, transparent);
    transition: width var(--dur-small) var(--ease-standard);
  }
  .update-actions { display: flex; justify-content: flex-end; gap: .6rem; margin-top: 18px; }
  .later-btn, .primary-btn {
    padding: .5rem 1rem; border-radius: var(--radius-sm); font-size: var(--fs-m); font-weight: 600; cursor: pointer;
    border: 1px solid transparent; background: var(--field-bg); color: var(--text);
    transition: background var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .later-btn:hover { background: var(--hover); }
  .primary-btn { background: var(--text); border-color: var(--text); color: var(--bg); }
  .primary-btn:hover { opacity: .88; }
</style>
