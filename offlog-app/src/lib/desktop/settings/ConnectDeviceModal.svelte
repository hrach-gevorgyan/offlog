<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { onDestroy, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut } from '../../motion';
  import { trapFocus, keyboardScroll } from '../../focusTrap';
  import { showError } from '../../store';
  import { getDeviceLastSeen } from '../../db';
  import { invokeTauri } from '../../../config';
  import { discoveredHosts, isScanning, scanForHosts, stopScan, pairWithHost, type DiscoveredHost } from '../../discovery';
  import { isPairingCodeComplete, formatPairingCode } from '../../pairingCode';
  import { pairingQrText, type PairingOffer } from '../../pairingQr';
  import PairingQr from '../PairingQr.svelte';

  // Android: find the PC via mDNS, then exchange a code shown on the PC's
  // own screen for real credentials (discovery.ts's pairWithHost()).
  // Desktop/Tauri: generate that code in the first place.
  // Stays mounted while Settings is open: what was typed survives a close
  // and reopen, while the watch below clears every finished or stale result.
  interface Props {
    open: boolean;
    isAndroid: boolean;
    isTauri: boolean;
    /** After a successful pairing: re-read the sync URL and credentials it wrote. */
    onpaired: () => Promise<void>;
  }

  let { open = $bindable(), isAndroid, isTauri, onpaired }: Props = $props();

  // Fixed for the panel's life, like the platform itself.
  const onTauri = untrack(() => isTauri);
  const connectTitle = onTauri ? 'Connect a phone' : 'Connect to my computer';

  let selectedHost = $state.raw<DiscoveredHost | null>(null);
  let pairingCode = $state('');
  let pairingBusy = $state(false);
  let pairingError = $state('');
  // "Incorrect or expired code." deliberately never distinguishes a typo
  // from a dead/locked-out code (see discovery.ts's own comment on why),
  // so a repeated failure has to nudge toward the fix generically rather
  // than naming the cause.
  let pairingFailCount = $state(0);
  // A distinct success state, rather than resetting to the initial "Find
  // my computer" screen: with nothing acknowledging that pairing worked,
  // the modal reads as stuck.
  let pairSuccessName = $state<string | null>(null);

  let scanAttempted = $state(false);
  function startDeviceScan() {
    selectedHost = null;
    pairingError = '';
    pairSuccessName = null;
    scanAttempted = true;
    scanForHosts();
  }

  async function submitPairingCode() {
    if (!selectedHost) return;
    pairingBusy = true;
    pairingError = '';
    try {
      const pairedName = selectedHost.name;
      await pairWithHost(selectedHost, pairingCode);
      // Required: without it the Advanced tab's form keeps whatever
      // username/password it was mounted with — invisible in the masked
      // password field — so a later "Save & restart sync" overwrites the
      // just-paired credentials with the old ones.
      await onpaired();
      selectedHost = null;
      pairingCode = '';
      pairSuccessName = pairedName;
      pairingFailCount = 0;
    } catch (e) {
      pairingFailCount++;
      pairingError = e instanceof Error ? e.message : 'Could not connect. Please try again.';
      if (pairingFailCount >= 3) pairingError += ' Check the code on your computer, or open Connect a phone there again for a new one.';
    } finally {
      pairingBusy = false;
    }
  }

  let pcOffer = $state.raw<PairingOffer | null>(null);
  let pcPairingBusy = $state(false);
  // Same confirmation need as the phone side above, but the PC has no
  // direct signal that pairing finished — the phone drives that
  // handshake entirely. Polling
  // getDeviceLastSeen() for a name that wasn't there when the code was
  // generated is the only way this side can tell; 3s is frequent enough
  // to feel live without hammering the local DB read.
  let pcPairedDeviceName = $state<string | null>(null);
  // Set the instant the "pairing-succeeded" Tauri event arrives (see
  // pairing.rs's own comment) -- true well before pcPairedDeviceName can
  // resolve a real name, since that still depends on the phone's first
  // sync write reaching getDeviceLastSeen(). Success is shown off this
  // flag; the name upgrades in place once the poll below finds it.
  let pcJustPaired = $state(false);
  // An Offlog too old for encrypted sync tried this code (pairing.rs turns
  // it away; that phone can only say "Incorrect or expired code").
  let pcOldAppRefused = $state(false);
  let pcPollTimer: ReturnType<typeof setInterval> | null = null;
  function stopPcPairPoll() {
    if (pcPollTimer) { clearInterval(pcPollTimer); pcPollTimer = null; }
  }
  // Mirrors pairing.rs's own CODE_TTL (5 min) purely for display: the code
  // dies server-side silently, and without this the PC screen kept showing
  // the same digits indefinitely with no cue they'd stopped working, so a
  // user re-reading the (unchanged) code and retyping it correctly on the
  // phone just got "Incorrect or expired code." with no way to tell why.
  let pcPairingExpired = $state(false);
  let pcPairingExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  function clearPcPairingExpiryTimer() {
    if (pcPairingExpiryTimer) { clearTimeout(pcPairingExpiryTimer); pcPairingExpiryTimer = null; }
  }
  async function startPcPairPoll() {
    stopPcPairPoll();
    let before: Set<string>;
    try {
      before = new Set((await getDeviceLastSeen()).map(d => d.device));
    } catch {
      showError('Could not check for a connected device. Please try again.');
      return;
    }
    // Settings can close during the read above; onDestroy has already run.
    if (settingsGone) return;
    const started = Date.now();
    pcPollTimer = setInterval(async () => {
      // A phone paired before brings no new name, so this ends by itself.
      if (Date.now() - started > 5 * 60 * 1000) { stopPcPairPoll(); return; }
      try {
        const now = await getDeviceLastSeen();
        const found = now.find(d => !before.has(d.device));
        if (found) { pcPairedDeviceName = found.device; stopPcPairPoll(); clearPcPairingExpiryTimer(); }
      } catch {
        // Transient read failure -- next tick tries again rather than
        // surfacing an error for every missed 3s poll.
      }
    }, 3000);
  }
  async function generatePcPairingCode() {
    pcPairingBusy = true;
    pcPairedDeviceName = null;
    pcJustPaired = false;
    pcOldAppRefused = false;
    pcPairingExpired = false;
    clearPcPairingExpiryTimer();
    try {
      pcOffer = await invokeTauri<PairingOffer>('generate_pairing_code');
      if (!open || settingsGone) { pcOffer = null; cancelPcCode(); return; }
      pcPairingExpiryTimer = setTimeout(() => { pcPairingExpired = true; stopPcPairPoll(); }, 5 * 60 * 1000);
      startPcPairPoll();
    } catch {
      showError('Could not generate a pairing code. Please try again.');
    } finally {
      pcPairingBusy = false;
    }
  }
  // A code off the screen must stop working: someone may have photographed it.
  const cancelPcCode = () => invokeTauri('cancel_pairing_code').catch(() => {});
  // The Rust side emits this the instant the handshake itself succeeds --
  // see pairing.rs's own comment. One listener per Settings mount, removed
  // on close: Settings remounts on every open and the app stays in the tray.
  // Harmless to receive while no code is showing (nothing reads
  // pcJustPaired outside the pcPairingCode-shown states below).
  let unlistenPairing: (() => void) | null = null, unlistenOldApp: (() => void) | null = null, settingsGone = false;
  if (onTauri) {
    import('@tauri-apps/api/event').then(({ listen }) => listen('pairing-succeeded', () => {
      pcJustPaired = true;
      clearPcPairingExpiryTimer();
    })).then(un => { if (settingsGone) un(); else unlistenPairing = un; }).catch(() => {});
    import('@tauri-apps/api/event').then(({ listen }) => listen('pairing-refused-old-app', () => { pcOldAppRefused = true; }))
      .then(un => { if (settingsGone) un(); else unlistenOldApp = un; }).catch(() => {});
  }
  onDestroy(() => { settingsGone = true; unlistenPairing?.(); unlistenOldApp?.(); });
  // Opening the dialog makes the code; one fails or expires, a button makes another.
  let pcConnectOpen = $state(false);
  onDestroy(() => { stopPcPairPoll(); clearPcPairingExpiryTimer(); if (pcConnectOpen) cancelPcCode(); });
  onDestroy(() => stopScan());

  function close() { open = false; }

  // Stop polling (and clear any stale success message on either side)
  // once the modal closes, so it doesn't keep running in the background
  // or show last time's result if it's reopened.
  watch(() => open, () => { if (!open) { pcOffer = null; stopPcPairPoll(); clearPcPairingExpiryTimer(); pcPairedDeviceName = null; pcJustPaired = false; pcOldAppRefused = false; pairSuccessName = null; scanAttempted = false; } });
  // scanForHosts() runs for a fixed 10s then flips isScanning back to
  // false on its own -- with nothing found, the button reverting to
  // "Find my computer" would be the only signal, indistinguishable from "still
  // running" or "silently failed." True only once a scan has actually
  // completed with zero hosts, so it's not shown before any scan ran.
  let scanFoundNothing = $derived(scanAttempted && !$isScanning && $discoveredHosts.length === 0);
  watch(() => open, () => { if (isTauri && open !== pcConnectOpen) { pcConnectOpen = open; if (open) generatePcPairingCode(); else cancelPcCode(); } });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if open}
  <div class="mini-modal-scrim" onclick={(e) => { if (e.target === e.currentTarget) close(); }} in:fade={scrimIn} out:fade={scrimOut}>
    <div class="mini-modal" use:trapFocus role="dialog" aria-modal="true" aria-label={connectTitle} in:dialogIn out:dialogOut>
      <div class="mini-modal-head">
        <span class="mini-modal-title">{connectTitle}</span>
        <button class="mini-modal-close" onclick={close} aria-label="Close">✕</button>
      </div>
      <div class="mini-modal-body" {@attach keyboardScroll}>
        {#if isAndroid}
          {#if pairSuccessName}
            <p class="setting-hint success-hint" role="status">✓ Connected to "{pairSuccessName}" — syncing now.</p>
          {:else if !selectedHost}
            <button class="export-btn" onclick={startDeviceScan} disabled={$isScanning}>
              {$isScanning ? 'Looking for your computer…' : 'Find my computer'}
            </button>
            {#each $discoveredHosts as host (host.uuid)}
              <div class="setting-row">
                <span class="storage-info">Found "{host.name}"</span>
                <button class="export-btn" onclick={() => { selectedHost = host; stopScan(); }}>Connect</button>
              </div>
            {/each}
            {#if scanFoundNothing}
              <p class="setting-hint setting-hint-warn" role="status">No computer found. Make sure Sync is turned on there and both devices are on the same Wi-Fi network, then try again.</p>
            {/if}
          {:else}
            <p class="setting-hint">Enter the code shown on the "{selectedHost.name}" screen.</p>
            <label class="field-label">
              Pairing code
              <input bind:value={pairingCode} placeholder="K7P2-9XQM-R4" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="16" disabled={pairingBusy} />
            </label>
            {#if pairingError}<p class="setting-hint setting-hint-warn" role="alert">{pairingError}</p>{/if}
          {/if}
        {:else if isTauri}
          {#if pcPairedDeviceName}
            <p class="pair-done" role="status">Connected to {pcPairedDeviceName}</p>
            <p class="pair-note">Your tasks are syncing now.</p>
          {:else if pcJustPaired}
            <!-- The name isn't known yet -- pairing-succeeded fires before
                 the phone's first sync write ever reaches
                 getDeviceLastSeen(), which is the only way this side
                 learns a device's chosen name. The poll above keeps
                 running and upgrades this to the named message once it
                 resolves. -->
            <p class="pair-done" role="status">Your phone is connected</p>
            <p class="pair-note">Your tasks are syncing now.</p>
          {:else if pcOffer && pcPairingExpired}
            <p class="setting-hint setting-hint-warn" role="status">This code has expired. Each one works for 5 minutes.</p>
          {:else if pcOffer}
            <ol class="pair-steps">
              <li><span>Open Offlog on your phone</span></li>
              <li><span>Go to <b>Settings</b>, then <b>Sync</b></span></li>
              <li><span>Tap <b>Connect to my computer</b>, then <b>{pcOffer.addresses.length ? 'Scan the code' : 'Type it instead'}</b></span></li>
            </ol>
            {#if pcOffer.addresses.length}
              <PairingQr text={pairingQrText(pcOffer)} />
            {/if}
            <p class="pairing-code">{formatPairingCode(pcOffer.code)}</p>
            <p class="pair-note">Works once, for 5 minutes. Use the same Wi-Fi on both.</p>
            {#if pcOldAppRefused}<p class="setting-hint setting-hint-warn" role="alert">A phone with an older Offlog tried this code. Update Offlog on the phone, then try again.</p>{/if}
          {:else if !pcPairingBusy}
            <p class="setting-hint setting-hint-warn">Sync is still starting. Try again in a moment.</p>
          {/if}
        {/if}
      </div>
      <!-- Every other mini-modal in Settings pins its primary action(s) to
           a footer, separated from the scrolling body; this one does too. The scan list's "Find
           my computer"/per-host "Connect" and desktop's "Generate a code"
           stay in the body: those build/refresh a list rather than close
           the dialog, the same distinction that keeps Conflicts' Refresh
           and per-item "Keep this" inline too. -->
      {#if isAndroid && pairSuccessName}
        <div class="mini-modal-actions">
          <button class="btn-primary" onclick={close}>Done</button>
        </div>
      {:else if isAndroid && selectedHost}
        <div class="mini-modal-actions">
          <button class="export-btn" onclick={() => { selectedHost = null; pairingCode = ''; pairingError = ''; pairingFailCount = 0; }} disabled={pairingBusy}>Cancel</button>
          <button class="btn-primary" onclick={submitPairingCode} disabled={pairingBusy || !isPairingCodeComplete(pairingCode)}>
            {pairingBusy ? 'Connecting…' : 'Connect'}
          </button>
        </div>
      {:else if isTauri && (pcPairedDeviceName || pcJustPaired)}
        <!-- Matches Android's own success state: an explicit close now
             that pairing actually finished, instead of leaving "Generate
             a new code" as the only visible control and making someone
             reach for the modal's own ✕ to confirm they're done. -->
        <div class="mini-modal-actions">
          <button class="btn-primary" onclick={close}>Done</button>
        </div>
      {:else if isTauri && (!pcOffer || pcPairingExpired) && !pcPairingBusy}
        <div class="mini-modal-actions">
          <button class="btn-primary" onclick={generatePcPairingCode}>
            {pcOffer ? 'New code' : 'Try again'}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .pair-steps { margin: 0 auto .5rem; padding: 0; list-style: none; counter-reset: s; display: flex; flex-direction: column; gap: .45rem; font-size: var(--fs-m); color: var(--muted); }
  .pair-steps li { counter-increment: s; display: grid; grid-template-columns: 1.5rem 1fr; gap: .6rem; align-items: baseline; }
  .pair-steps li::before { content: counter(s); height: 1.5rem; line-height: 1.5rem; border-radius: 50%; text-align: center; font-size: var(--fs-s); font-weight: 700; color: var(--text); background: color-mix(in srgb, var(--text) 10%, transparent); }
  .pair-steps b { color: var(--text); font-weight: 600; }
  .pair-note { margin: 0; text-align: center; font-size: var(--fs-s); color: var(--faint); }
  .pair-done { margin: .4rem 0 0; text-align: center; font-size: var(--fs-l); font-weight: 700; color: var(--success-ink); }
  .pairing-code { margin: 0; font-size: 1.5rem; font-weight: 700; letter-spacing: .12em; text-align: center; user-select: text; }
</style>
