<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../../motion';
  import { trapFocus } from '../../focusTrap';
  import { confirmAction } from '../../confirm';
  import { showError, projects as projectsStore, spaces as spacesStore } from '../../store';
  import { resolveConflict, type ConflictInfo, type ConflictVersion } from '../../db';
  import { fmtLastSynced } from '../../utils';
  import { today } from '../../today';
  import { keepVersionPrompt } from '../../shared/conflictPrompt';
  import { fmtConflictValue, conflictFieldLabel, conflictSubject, conflictFields, statusNamesOf, placeNamesOf } from '../../shared/conflictFormat';

  // The list itself is loaded by SettingsPanel: the Sync tab counts it too.
  interface Props {
    open: boolean;
    conflictList: ConflictInfo[];
    loadingConflicts: boolean;
    conflictCount: number;
    /** Custom-field ids to names, so the diff doesn't read as gibberish. */
    conflictFieldNames: Record<string, string>;
    deviceName: string;
    onrefresh: () => Promise<void>;
  }

  let { open = $bindable(), conflictList, loadingConflicts, conflictCount, conflictFieldNames, deviceName, onrefresh }: Props = $props();

  async function resolve(c: ConflictInfo, v: ConflictVersion) {
    const ok = await confirmAction(
      keepVersionPrompt(c, v),
      { confirmLabel: 'Keep this one', danger: true },
    );
    if (!ok) return;
    try {
      await resolveConflict(c.docId, v.isCurrent ? 'current' : 'other', v.rev, c.versions.map(x => x.doc._rev));
      await onrefresh();
      if (!conflictList.length) open = false;
    } catch (e) {
      if ((e as Error)?.name !== 'ConflictChangedError') { showError('Could not resolve conflict. Please try again.'); return; }
      showError((e as Error).message);
      await onrefresh();
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if open}
  <div class="mini-modal-scrim" onclick={(e) => { if (e.target === e.currentTarget) open = false; }} in:fade={scrimIn} out:fade={scrimOut}>
    <div class="mini-modal" use:trapFocus role="dialog" aria-modal="true" aria-label="Resolve conflicts" in:dialogIn out:dialogOut>
      <div class="mini-modal-head">
        <span class="mini-modal-title">Resolve conflicts</span>
        <button class="mini-modal-close" onclick={() => open = false} aria-label="Close">✕</button>
      </div>
      <div class="mini-modal-body">
        <div class="setting-row">
          <span class="storage-info">
            {#if loadingConflicts}Loading…
            {:else if conflictList.length}{conflictList.length} item{conflictList.length === 1 ? '' : 's'} edited on two devices
            {:else if conflictCount}{conflictCount} conflict{conflictCount === 1 ? '' : 's'}
            {:else}No conflicts left{/if}
          </span>
          <button class="export-btn" onclick={onrefresh} disabled={loadingConflicts}>Refresh</button>
        </div>
        {#each conflictList as c (c.docId)}
          <div class="conflict-item">
            <div class="conflict-item-title">{conflictSubject(c).name}{#if conflictSubject(c).kind}{' '}<span class="conflict-item-type">({conflictSubject(c).kind})</span>{/if}</div>
            {#if c.differing.length}
              <div class="conflict-diff-note">
                Differs in {conflictFields(c.differing).map(conflictFieldLabel).join(', ')} — keeping one discards the other{c.versions.length > 2 ? 's' : ''}.
              </div>
            {:else}
              <div class="conflict-diff-note">Same content on every device — keep either.</div>
            {/if}
            {#each c.versions as v (v.rev || 'current')}
              <div class="conflict-version">
                <div class="conflict-item-row">
                  <span class="conflict-item-meta"
                        title={v.isNewest ? "Latest by this device's own clock — a device set to the wrong time can claim this wrongly, so check the values below" : ''}>
                    {v.doc.source ?? 'Unknown device'}{v.doc.source === deviceName ? ' (this device)' : ''}{v.isCurrent ? ' · shown now' : ''}{v.isNewest ? ' · newest' : ''}
                    — updated {fmtLastSynced(String(v.doc.updated_at ?? v.doc.created_at ?? ''), $today)}
                  </span>
                  <button class="export-btn" onclick={() => resolve(c, v)} aria-label="Keep this: the version from {v.doc.source ?? 'an unknown device'}{v.isCurrent ? ', shown now' : ''}, of {conflictSubject(c).name}">Keep this</button>
                </div>
                {#each conflictFields(c.differing) as f}
                  <div class="conflict-field">
                    <span class="conflict-field-name">{conflictFieldLabel(f)}</span>
                    <span class="conflict-field-value">{#if f === 'color' && typeof v.doc[f] === 'string'}<i class="cswatch" style:background={v.doc[f]}></i>{/if}{fmtConflictValue(f, v.doc[f], conflictFieldNames, statusNamesOf($projectsStore), placeNamesOf([...$projectsStore, ...$spacesStore]))}</span>
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .cswatch { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
  .conflict-item {
    display: flex; flex-direction: column; gap: .3rem;
    background: var(--surface); border: 1px solid transparent; border-radius: var(--radius-sm);
    padding: .5rem .65rem; box-shadow: var(--elev-1);
  }
  .conflict-item-title { font-size: var(--fs-s); font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
  .conflict-item-type { font-weight: 400; color: var(--faint); }
  .conflict-item-row { display: flex; align-items: center; gap: .75rem; }
  .conflict-item-meta { font-size: var(--fs-xs); color: var(--muted); flex: 1; min-width: 0; overflow-wrap: anywhere; }

  /* What actually differs. Without this the screen asks a person to choose
     between two device names and two timestamps, with no way to see what
     either choice costs. */
  .conflict-diff-note { font-size: var(--fs-xs); color: var(--muted); }
  .conflict-version {
    display: flex; flex-direction: column; gap: .2rem;
    padding-top: .4rem; margin-top: .2rem;
  }
  .conflict-field { display: flex; gap: .5rem; font-size: var(--fs-s); line-height: 1.45; }
  .conflict-field-name { color: var(--faint); min-width: 5.5rem; flex-shrink: 0; }
  /* A note keeps its line breaks; a long word wraps instead of being cut. */
  .conflict-field-value { color: var(--text); min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
