<script lang="ts">
  import { ICON } from '../../shared/iconPaths';
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import type { TaskAttachment } from '../../types';
  import { ATTACHMENT_MAX_PER_TASK } from '../../db';
  import { formatAttachmentSize } from '../../attachments';

  interface Props {
    showAttachmentsBlock: boolean;
    attachments: TaskAttachment[];
    thumbnailUrls: Record<string, string>;
    attachmentBusy: boolean;
    attachmentError: string;
    openAttachment: (key: string, filename: string) => void;
    saveAttachment: (key: string, filename: string) => void;
    removeAttachment: (key: string) => void;
    onFilesPicked: (e: Event) => void;
  }

  let {
    showAttachmentsBlock = $bindable(),
    attachments,
    thumbnailUrls,
    attachmentBusy,
    attachmentError,
    openAttachment,
    saveAttachment,
    removeAttachment,
    onFilesPicked
  }: Props = $props();

  // A stored file needs a second click: once the task closes it is gone for good.
  let confirming = $state<string | null>(null);
  function remove(key: string) {
    if (!key.startsWith('pending:') && confirming !== key) { confirming = key; return; }
    confirming = null;
    removeAttachment(key);
  }
  // The confirm button replaces the focused ×, so focus moves onto it.
  const focusNow = (node: HTMLElement) => node.focus();

  let attachFileInputEl = $state<HTMLInputElement>()!;
</script>

          <div class="extra-block">
            <button type="button" class="extra-block-toggle" onclick={() => showAttachmentsBlock = !showAttachmentsBlock} aria-expanded={showAttachmentsBlock}>
              <span class="xb-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.attach}</svg></span><span class="field-label">
                Attachments{#if attachments.length} <span class="checklist-progress">{attachments.length}</span>{/if}
              </span>
              <svg class="section-chevron" class:open={showAttachmentsBlock} viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,1 7,5 2,9"/></svg>
            </button>
            {#if showAttachmentsBlock}
              <div class="extra-block-body attachments-field" in:slide={revealIn} out:slide={revealOut}>
                {#each attachments as a (a.key)}
                  <div class="attachment-row">
                    <button type="button" class="attachment-open" onclick={() => openAttachment(a.key, a.filename)} title="Open {a.filename}" aria-label="Open {a.filename}">
                      {#if thumbnailUrls[a.key]}
                        <img class="attachment-thumb" src={thumbnailUrls[a.key]} alt="" />
                      {:else}
                        <span class="attachment-file-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.attach}</svg>
                        </span>
                      {/if}
                      <span class="attachment-name">{a.filename}</span>
                      <span class="attachment-size">{formatAttachmentSize(a.size)}</span>
                    </button>
                    <button type="button" class="attachment-act" onclick={() => saveAttachment(a.key, a.filename)} title="Save a copy" aria-label="Save a copy of {a.filename}"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html ICON.saveFile}</svg></button>
                    {#if confirming === a.key}
                      <button type="button" class="confirm-remove" onclick={() => remove(a.key)} onblur={() => confirming = null} disabled={attachmentBusy} use:focusNow aria-label="Remove {a.filename} for good">Remove</button>
                    {:else}
                      <button type="button" class="checklist-remove" onclick={() => remove(a.key)} disabled={attachmentBusy} title="Remove" aria-label="Remove attachment {a.filename}">×</button>
                    {/if}
                  </div>
                {/each}
                <button type="button" class="attach-file-btn" disabled={attachmentBusy || attachments.length >= ATTACHMENT_MAX_PER_TASK} onclick={() => attachFileInputEl.click()}>
                  {attachmentBusy ? 'Attaching…' : attachments.length >= ATTACHMENT_MAX_PER_TASK ? `Max ${ATTACHMENT_MAX_PER_TASK} attachments reached` : '+ Attach a file, or drop or paste one'}
                </button>
                <!-- No `accept` restriction -- any file type is attachable except
                     HEIC/HEIF (rejected in attachOneFile() with a clear message);
                     `accept` can't express a negation, so this intentionally lets
                     the OS picker show everything and relies on the JS check. -->
                <input
                  bind:this={attachFileInputEl}
                  type="file" multiple class="file-pick"
                  onchange={onFilesPicked}
                />
                {#if attachmentError}<p class="dup-name-hint" role="alert">{attachmentError}</p>{/if}
              </div>
            {/if}
          </div>

<style>
  /* Base element styles live here, not in CardDetail's :global block:
     a :global() element selector also matches nested components'
     internals (CustomSelect, CalendarPicker), which the scoped
     original never did. */
  button {
    padding: .38rem .8rem; border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong); cursor: pointer;
    background: var(--surface); color: var(--text); font-size: var(--fs-m); font-weight: 500;
  }
  .confirm-remove { padding: .2rem .6rem; font-size: var(--fs-s); color: var(--danger); flex-shrink: 0; }
  .file-pick { display: none; }
</style>
