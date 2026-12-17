<script lang="ts">
  import { watch } from '../watch.svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../motion';
  import { openNoticeRequest } from './openNotice';
  import { closeOnBack } from '../modalStack';
  import { trapFocus, keyIsFor } from '../focusTrap';
  import { ICON } from '../shared/iconPaths';
  import { attachmentExtension, formatAttachmentSize } from '../attachments';

  // Same shape as ConfirmDialog: mounted once, toggled by the store, with the
  // back-button layer pushed per request and the answer carried through the
  // history.back() round-trip.
  let { locked = false }: { locked?: boolean } = $props();
  let panel = $state<HTMLElement>();
  let popLayer = $state<(() => void) | null>(null);
  let pending = $state.raw({ open: false, dontAsk: false });
  let dontAsk = $state(false);

  watch(() => [$openNoticeRequest, popLayer], () => {
    if ($openNoticeRequest && !popLayer) {
      pending = { open: false, dontAsk: false };
      dontAsk = false;
      popLayer = closeOnBack(() => {
        $openNoticeRequest?.resolve(pending);
        openNoticeRequest.set(null);
        popLayer = null;
      });
    }
  });

  watch(() => [locked, $openNoticeRequest], () => { if (locked && $openNoticeRequest) respond(false); });

  function respond(open: boolean) {
    pending = { open, dontAsk: open && dontAsk };
    if (popLayer) popLayer();
    else { $openNoticeRequest?.resolve(pending); openNoticeRequest.set(null); }
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (!$openNoticeRequest || locked || !keyIsFor(e, panel)) return;
    if (e.key === 'Escape') { e.preventDefault(); respond(false); }
    // A focused button or the tick box answers Enter itself (Cancel must stay Cancel).
    if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement)) { e.preventDefault(); respond(true); }
  }

  let ext = $derived($openNoticeRequest ? attachmentExtension($openNoticeRequest.filename).slice(0, 4).toUpperCase() : '');
</script>

<svelte:window onkeydown={onWindowKeydown}/>

{#if $openNoticeRequest}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="notice-scrim" onclick={(e) => { if (e.target === e.currentTarget) respond(false); }} in:fade={scrimIn} out:fade={scrimOut}></div>
  <div class="notice-panel" bind:this={panel} role="alertdialog" aria-modal="true" aria-labelledby="open-notice-title" aria-describedby="open-notice-text" use:trapFocus in:dialogIn out:dialogOut>
    <div class="notice-head">
      <span class="notice-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{@html ICON.fileCaution}</svg></span>
      <h2 class="notice-title" id="open-notice-title">Open this file?</h2>
    </div>
    <p class="notice-text" id="open-notice-text">It opens in its default app on this PC. Programs and scripts can harm your computer, so only open files you trust. Changes you make there aren't saved back to Offlog; use Save a copy to keep them.</p>
    <div class="notice-file">
      {#if $openNoticeRequest.thumbUrl}
        <img class="notice-thumb" src={$openNoticeRequest.thumbUrl} alt="" />
      {:else}
        <span class="notice-ext" aria-hidden="true">{ext || 'FILE'}</span>
      {/if}
      <span class="notice-name"><b>{$openNoticeRequest.filename}</b><span>{formatAttachmentSize($openNoticeRequest.size)}</span></span>
    </div>
    <div class="notice-foot">
      <label class="notice-check"><input type="checkbox" bind:checked={dontAsk} /> Don't ask again</label>
      <button class="cancel-btn" onclick={() => respond(false)}>Cancel</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button class="ok-btn" onclick={() => respond(true)} autofocus>Open</button>
    </div>
  </div>
{/if}

<style>
  .notice-scrim { position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 700; }
  .notice-panel {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);
    z-index: 701; width: min(380px, 90vw); box-sizing: border-box;
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: calc(var(--radius) + 4px);
    box-shadow: var(--elev-3); padding: 1.35rem 1.4rem 1.1rem;
  }
  .notice-head { display: flex; align-items: center; gap: .75rem; margin-bottom: .35rem; }
  .notice-icon {
    width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0;
    display: inline-flex; align-items: center; justify-content: center;
    color: var(--muted); border: 1px solid var(--glass-edge); background: color-mix(in srgb, var(--text) 4%, transparent);
  }
  .notice-title { margin: 0; font-size: var(--fs-xl, 1.06rem); font-weight: 600; color: var(--text); letter-spacing: -.01em; }
  .notice-text { margin: 0 0 1rem calc(34px + .75rem); font-size: var(--fs-m); line-height: 1.55; color: var(--muted); }
  .notice-file {
    display: flex; align-items: center; gap: .7rem; margin-bottom: 1rem; padding: .55rem .75rem .55rem .55rem;
    border: 1px solid var(--glass-edge); border-radius: var(--radius); background: color-mix(in srgb, var(--text) 3%, transparent);
  }
  .notice-thumb, .notice-ext { width: 36px; height: 36px; border-radius: 7px; flex-shrink: 0; border: 1px solid var(--border); }
  .notice-thumb { object-fit: cover; }
  .notice-ext {
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 10px; font-weight: 700; letter-spacing: .04em; color: var(--muted);
  }
  .notice-name { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .notice-name b { font-size: var(--fs-m); font-weight: 600; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .notice-name span { font-size: var(--fs-s); color: var(--faint); }
  .notice-foot { display: flex; align-items: center; gap: .6rem; }
  .notice-check { margin-right: auto; display: flex; align-items: center; gap: .5rem; font-size: var(--fs-m); color: var(--faint); cursor: pointer; }
  .notice-check input { accent-color: var(--text); margin: 0; }
  /* Same pills as ConfirmDialog. */
  .cancel-btn, .ok-btn {
    height: 34px; padding: 0 16px; border-radius: 999px; font-size: var(--fs-m); font-weight: 600; cursor: pointer;
    border: 1px solid var(--glass-edge); background: none; color: var(--text);
    transition: background var(--dur-hover) var(--ease-hover), border-color var(--dur-hover) var(--ease-hover);
  }
  .cancel-btn:hover { border-color: var(--glass-edge-hover); background: color-mix(in srgb, var(--text) 4%, transparent); }
  .ok-btn { background: color-mix(in srgb, var(--text) 7%, transparent); border-color: color-mix(in srgb, var(--text) 24%, transparent); }
  .ok-btn:hover { background: color-mix(in srgb, var(--text) 11%, transparent); border-color: color-mix(in srgb, var(--text) 34%, transparent); }
</style>
