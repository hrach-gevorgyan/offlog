<script lang="ts">
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../../motion';
  import { trapFocus } from '../../focusTrap';

  // What a picked backup would restore, before anything is written.
  interface Props {
    preview: { toCreate: number; toSkip: number; byType: Record<string, number> } | null;
    fileName: string;
    /** Already formatted for display; '' when unknown. */
    fileModified: string;
    oncancel: () => void;
    onconfirm: () => void;
  }

  let { preview, fileName, fileModified, oncancel, onconfirm }: Props = $props();
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if preview}
  <div class="mini-modal-scrim" onclick={(e) => { if (e.target === e.currentTarget) oncancel(); }} in:fade={scrimIn} out:fade={scrimOut}>
    <div class="mini-modal" use:trapFocus role="dialog" aria-modal="true" aria-label="Restore from backup" in:dialogIn out:dialogOut>
      <div class="mini-modal-head">
        <span class="mini-modal-title">Restore from backup</span>
        <button class="mini-modal-close" onclick={oncancel} aria-label="Close">✕</button>
      </div>
      <div class="mini-modal-body">
        {#if fileName}
          <p class="setting-hint import-filename">
            <strong>{fileName}</strong>{#if fileModified}&nbsp;— modified {fileModified}{/if}
          </p>
        {/if}
        <p class="setting-hint">
          Will restore <strong>{preview.byType.space}</strong> space{preview.byType.space === 1 ? '' : 's'},
          <strong>{preview.byType.project}</strong> project{preview.byType.project === 1 ? '' : 's'},
          <strong>{preview.byType.task}</strong> task{preview.byType.task === 1 ? '' : 's'}{#if preview.toSkip > 0} — <strong>{preview.toSkip}</strong> unrecognized entr{preview.toSkip === 1 ? 'y' : 'ies'} will be skipped{/if}.
          Anything you already have that is also in this backup goes back to the backup's version, not a copy, so changes made to it since are replaced.
          Anything created after the backup stays as it is.
        </p>
      </div>
      <div class="mini-modal-actions">
        <button class="export-btn" onclick={oncancel}>Cancel</button>
        <button class="btn-primary" onclick={onconfirm}>Import {preview.toCreate} item{preview.toCreate === 1 ? '' : 's'}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  /* The app deliberately produces several similarly-named backups on the
     same device (daily auto-backups, manual full/per-project exports) --
     this is the only line confirming which actual file got picked, not
     just what importing it would do. */
  .import-filename {
    font-family: var(--mono); background: var(--col-bg);
    padding: .5rem .65rem; border-radius: var(--radius-sm);
  }
</style>
