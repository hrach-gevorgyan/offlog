<script lang="ts">
  import { watch } from '../../watch.svelte';
  import { keepVersionPrompt } from '../../shared/conflictPrompt';
  // Settings → Sync on the phone: SyncSettings' behaviour (toggle, status,
  // pairing from Android, device name, devices seen, conflicts) with
  // phone chrome. The server address itself lives in Advanced.
  import { onDestroy, onMount } from 'svelte';
  import {
    syncState, startSync, cancelSync, getDeviceLastSeen,
    getConflicts, resolveConflict, getCustomFieldDefs, type ConflictInfo, type ConflictVersion,
  } from '../../db';
  import { showError, projects, spaces } from '../../store';
  import { getSyncHostRecord, type SyncHostRecord } from '../../db';
  import { confirmAction } from '../../confirm';
  import { getSyncUrl, getDeviceName, setDeviceName, isSyncEnabled, setSyncEnabled, shouldAskDeviceNameForSync, markDeviceNameAskedForSync, getPairedHostName, getPairedHostUuid, getDeviceId } from '../../../config';
  import { fmtLastSynced, timeAgo } from '../../utils';
  import { today } from '../../today';
  import { discoveredHosts, isScanning, scanForHosts, stopScan, pairWithHost, pairFromQr, staleHostAlert, type DiscoveredHost } from '../../discovery';
  import { isPairingCodeComplete } from '../../pairingCode';
  import type { PairingOffer } from '../../pairingQr';
  import { lanAllowed, checkLan, allowLanAndSync, syncsOverLan, LAN_WHY } from '../../localNetwork';
  import ScanCode from './ScanCode.svelte';
  import TopBar from '../TopBar.svelte';
  import Sheet from '../Sheet.svelte';
  import { push, showToast } from '../nav';
  import { I } from '../icons';
  import { runSyncNow, syncing } from './syncNow';
  import { fmtConflictValue, conflictFieldLabel, conflictSubject, conflictFields, statusNamesOf, placeNamesOf } from '../../shared/conflictFormat';

  const isAndroid = window.Capacitor?.getPlatform?.() === 'android';

  let syncUrl = $state.raw(getSyncUrl());
  let syncEnabled = $state.raw(isSyncEnabled());
  let deviceName = $state.raw(getDeviceName());

  let syncStatus = $state.raw(syncState.status);
  let lastSynced = $state.raw(syncState.lastSynced);
  let syncError = $state.raw(syncState.error);
  let conflictCount = $state.raw(syncState.conflictCount);
  let rejected = $state.raw(syncState.rejected);
  let hostHere = $state.raw(syncState.hostHere);
  // The page stays open across a pairing or a switch to Own server, so the
  // server and the paired computer are re-read with every sync change too.
  let pairedName = $state.raw(getPairedHostName());
  let pairedUuid = $state.raw(getPairedHostUuid());
  function onSyncChange() {
    // A finished sync may have brought the computer's name (meta:sync-host).
    if (syncState.lastSynced !== lastSynced) loadHost();
    syncStatus = syncState.status;
    lastSynced = syncState.lastSynced;
    syncError = syncState.error;
    conflictCount = syncState.conflictCount;
    rejected = syncState.rejected;
    hostHere = syncState.hostHere;
    syncUrl = getSyncUrl();
    pairedName = getPairedHostName();
    pairedUuid = getPairedHostUuid();
  }
  syncState.listeners.add(onSyncChange);
  onDestroy(() => syncState.listeners.delete(onSyncChange));
  onDestroy(() => stopScan());
  checkLan();

  const here = isAndroid ? 'phone' : 'device';
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  type Card = { tone: 'ok' | 'idle' | 'bad' | 'attn'; title: string; text: string; act?: 'sync' | 'retry' | 'on' | 'connect' | 'conflicts' | 'lan' };

  // The first time Sync goes on, the device name is asked for: it labels
  // this device's edits on the others.
  function toggleSyncEnabled() {
    syncEnabled = !syncEnabled;
    setSyncEnabled(syncEnabled);
    if (syncEnabled) startSync().catch(() => {}); else cancelSync();
    if (syncEnabled && shouldAskDeviceNameForSync()) { markDeviceNameAskedForSync(); openRename(); }
  }

  // ── Devices ──
  let deviceLastSeen = $state.raw<{ device: string; lastSeen: string; id: string }[]>([]);
  async function loadDeviceLastSeen() {
    try {
      deviceLastSeen = await getDeviceLastSeen();
    } catch {
      showError('Could not load recent devices. Please try again.');
    }
  }
  loadDeviceLastSeen();
  // The card already shows this device and the computer. Both are matched by
  // id too: after a rename a device's newest log still carries the old name.
  const myId = getDeviceId();
  let host = $state.raw<SyncHostRecord | null>(null);
  function loadHost() { getSyncHostRecord().then(h => (host = h), () => {}); }
  loadHost();
  const DAY = 24 * 3600e3;
  const recent = (iso: string) => Date.now() - new Date(iso).getTime() < DAY;

  let showRename = $state(false), renameSession = $state(0), nameDraft = $state('');
  function openRename() { nameDraft = deviceName; renameSession++; showRename = true; }
  // Sync that is already on (paired from another device) asks here, once.
  onMount(() => { if (syncEnabled && shouldAskDeviceNameForSync()) { markDeviceNameAskedForSync(); openRename(); } });
  function saveName(close: () => void) {
    setDeviceName(nameDraft);
    deviceName = getDeviceName();
    close();
  }

  // ── Connect to my computer ──
  // Sheet calls closeOnBack() at setup, so each real open needs a fresh {#key}.
  let showConnect = $state(false), connectSession = $state(0);
  function openConnect() { connectSession++; showConnect = true; typing = false; pairingError = ''; }

  // Scan first; typing is the way round a phone without a camera to spare.
  let typing = $state(false), showScan = $state(false), scanSession = $state(0), scanBusy = $state(false);
  function openScan() { pairingError = ''; scanSession++; showScan = true; }
  function typeInstead() { typing = true; startDeviceScan(); }
  function onScanDone(r: { offer?: PairingOffer; type?: boolean }) {
    showScan = false;
    if (!showConnect) return;
    if (r.type) typeInstead();
    else if (r.offer) pairScanned(r.offer);
  }
  async function pairScanned(offer: PairingOffer) {
    scanBusy = true;
    pairingError = '';
    try {
      await pairFromQr(offer);
      onPaired(offer.name);
    } catch (e) {
      pairingError = e instanceof Error ? e.message : 'Could not connect. Please try again.';
      // A scanned code can't be mistyped, so it was used or is too old.
      if (/^Incorrect or expired/.test(pairingError)) pairingError = 'That code has expired. Open Connect a phone on your computer again, then scan the new one.';
    } finally {
      scanBusy = false;
    }
  }
  function onPaired(name: string) {
    syncUrl = getSyncUrl();
    // pairWithHost's own start did nothing while sync was off.
    if (!syncEnabled) { syncEnabled = true; setSyncEnabled(true); startSync().catch(() => {}); }
    pairSuccessName = name;
  }

  let selectedHost = $state.raw<DiscoveredHost | null>(null);
  let pairingCode = $state('');
  let pairingBusy = $state(false);
  let pairingError = $state('');
  // "Incorrect or expired code" never says which, so repeated failures nudge
  // toward the fix generically.
  let pairingFailCount = $state(0);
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
      onPaired(pairedName);
      selectedHost = null;
      pairingCode = '';
      pairingFailCount = 0;
    } catch (e) {
      pairingFailCount++;
      pairingError = e instanceof Error ? e.message : 'Could not connect. Please try again.';
      if (pairingFailCount >= 3) pairingError += ' Check the code on your computer, or open Connect a phone there again for a new one.';
    } finally {
      pairingBusy = false;
    }
  }

  function onConnectClosed() {
    showConnect = false;
    pairSuccessName = null; scanAttempted = false;
    stopScan();
    // A pairing may have added a device.
    loadDeviceLastSeen();
    if (syncUrl && syncEnabled && shouldAskDeviceNameForSync()) { markDeviceNameAskedForSync(); openRename(); }
  }

  // ── Conflicts ──
  let showConflicts = $state(false), conflictsSession = $state(0), conflictSheet = $state<Sheet>()!;
  function openConflicts() { conflictsSession++; showConflicts = true; }
  let conflictList = $state.raw<ConflictInfo[]>([]);
  let loadingConflicts = $state(false);
  // Remembers which count was last attempted: without it a failing
  // getConflicts() re-fires the reactive load forever.
  let conflictsAttemptedFor = $state(-1);
  let conflictFieldNames = $state.raw<Record<string, string>>({});
  async function loadConflicts() {
    loadingConflicts = true;
    try {
      conflictList = await getConflicts();
      const defs = await getCustomFieldDefs();
      conflictFieldNames = Object.fromEntries(defs.map(d => [d.id, d.name]));
    } catch {
      showError('Could not load sync conflicts. Please try again.');
    } finally { loadingConflicts = false; }
  }

  async function resolve(c: ConflictInfo, v: ConflictVersion) {
    const ok = await confirmAction(
      keepVersionPrompt(c, v),
      { confirmLabel: 'Keep this one', danger: true },
    );
    if (!ok) return;
    try {
      await resolveConflict(c.docId, v.isCurrent ? 'current' : 'other', v.rev, c.versions.map(x => x.doc._rev));
      await loadConflicts();
      if (!conflictList.length) { conflictSheet?.close(); showToast('All conflicts resolved'); }
    } catch (e) {
      if ((e as Error)?.name !== 'ConflictChangedError') { showError('Could not resolve conflict. Please try again.'); return; }
      showError((e as Error).message);
      await loadConflicts();
    }
  }

  // Every device syncs through the paired computer, so the card shows this
  // device's one link: here ↔ that computer.
  // A server typed in under Own server has no paired computer behind it.
  let ownServer = $derived(!!syncUrl && !pairedUuid);
  let hubName = $derived(ownServer ? 'Your server' : host?.name || pairedName || 'Your computer');
  let hubInText = $derived(ownServer ? 'your server' : host?.name || pairedName || 'your computer');
  let conflictsShown = $derived(conflictList.length || conflictCount);
  let card = $derived(((): Card => {
    if (!syncUrl) return { tone: 'idle', title: 'Sync with your computer', text: `Keep this ${here} and your computer in step over your own Wi-Fi. Nothing goes to the cloud.`, act: isAndroid ? 'connect' : undefined };
    if (!syncEnabled) return { tone: 'idle', title: 'Sync is off', text: `Everything stays on this ${here}.`, act: 'on' };
    if (!$lanAllowed && syncsOverLan()) return { tone: 'bad', title: 'Sync needs your OK', text: `${LAN_WHY} Your changes are safe here until then.`, act: 'lan' };
    if ($staleHostAlert) return { tone: 'bad', title: `Connect to ${hubInText} again`, text: `${cap(hubInText)} is on this network, but Offlog on it was set up again since. Connect once more. Your changes are safe here.`, act: isAndroid ? 'connect' : undefined };
    if (syncStatus === 'syncing') return { tone: 'ok', title: 'Syncing…', text: lastSynced ? `Synced ${fmtLastSynced(lastSynced, $today)}` : 'First sync', act: 'sync' };
    if (syncStatus === 'offline') return { tone: 'idle', title: 'Offline', text: `${lastSynced ? `Synced ${fmtLastSynced(lastSynced, $today)}. ` : ''}Your changes are kept here and sync by themselves when ${ownServer ? 'your server is in reach again' : `this ${here} and ${hubInText} are on the same Wi-Fi`}.`, act: 'sync' };
    if (hostHere === 'moved') return { tone: 'bad', title: `Connect to ${hubInText} again`, text: `${cap(hubInText)} is on this network, at a new address this ${here} couldn't confirm. Connect once more. Your changes are safe here.`, act: isAndroid ? 'connect' : 'retry' };
    if (hostHere === 'blocked') return { tone: 'bad', title: `${cap(hubInText)} isn't letting Offlog in`, text: 'It is on this network, but something on it is in the way, usually Windows Firewall. On the computer, open Windows Security, Firewall & network protection, Allow an app through firewall, and allow Offlog and nyxdb. Your changes are safe here.', act: 'retry' };
    if (syncStatus === 'error' && !ownServer && /pair it again/i.test(syncError ?? '')) return { tone: 'bad', title: `Pair this ${here} again`, text: `${cap(hubInText)} no longer accepts this ${here}, usually after an update. Pair once more. Your changes are safe here.`, act: isAndroid ? 'connect' : 'retry' };
    if (syncStatus === 'error') return { tone: 'bad', title: 'Sync stopped', text: `${syncError || 'Something went wrong.'} Your changes are safe here.`, act: 'retry' };
    // Sync itself is fine, but a choice is waiting: the card says so, rather
    // than "Up to date" with a row further down that is easy to miss.
    if (conflictsShown > 0) return { tone: 'attn', title: `${conflictsShown} conflict${conflictsShown === 1 ? '' : 's'} to resolve`, text: 'Edited on two devices. Pick which version to keep. Everything else is synced.', act: 'conflicts' };
    if (lastSynced) return { tone: 'ok', title: 'Up to date', text: `Synced ${fmtLastSynced(lastSynced, $today)}`, act: 'sync' };
    return { tone: 'ok', title: 'Waiting for the first sync', text: 'This can take a minute.', act: 'sync' };
  })());
  // A name alone says "this device" only for an old entry without an id:
  // another phone may share the name.
  let others = $derived(deviceLastSeen.filter(d => d.id !== myId && !(host && d.id === host.device_id) && !(d.id === d.device && (d.device === deviceName || d.device === hubName))));
  let scanFoundNothing = $derived(scanAttempted && !$isScanning && $discoveredHosts.length === 0);
  watch(() => [conflictCount, conflictsAttemptedFor, loadingConflicts], () => {
    if (conflictCount > 0 && conflictCount !== conflictsAttemptedFor && !loadingConflicts) {
      conflictsAttemptedFor = conflictCount;
      loadConflicts();
    }
  });
</script>

<TopBar title="Sync" />

<section class="card {card.tone}" aria-labelledby="sync-title">
  <div class="pair" aria-hidden="true">
    <span class="end me"><span class="circ">{@html isAndroid ? I.phone : I.monitor}</span><b>{deviceName}</b><small>This {here}</small></span>
    <span class="link"><i>{@html card.tone === 'ok' ? I.check : card.tone === 'bad' || card.tone === 'attn' ? '!' : ''}</i></span>
    <span class="end"><span class="circ">{@html ownServer ? I.server : I.monitor}</span><b>{hubName}</b><small>Runs sync</small></span>
  </div>
  <h2 id="sync-title">{card.title}</h2>
  <p role="status">{card.text}</p>
  {#if rejected > 0}<p class="refused">Refused {rejected} item{rejected === 1 ? '' : 's'} from the sync server that none of your devices wrote. Nothing was changed.</p>{/if}
  {#if card.act === 'sync'}
    <button class="cbtn" onclick={runSyncNow} disabled={$syncing || syncStatus === 'syncing'}>{@html I.sync}Sync now</button>
  {:else if card.act === 'retry'}
    <button class="cbtn solid" onclick={runSyncNow} disabled={$syncing || syncStatus === 'syncing'}>{@html I.sync}Try again</button>
  {:else if card.act === 'on'}
    <button class="cbtn solid" onclick={toggleSyncEnabled}>Turn on sync</button>
  {:else if card.act === 'connect'}
    <button class="cbtn solid" onclick={openConnect}>Connect to my computer</button>
  {:else if card.act === 'lan'}
    <button class="cbtn solid" onclick={allowLanAndSync}>Allow</button>
  {:else if card.act === 'conflicts'}
    <button class="cbtn solid" onclick={openConflicts}>Review conflicts</button>
  {/if}
</section>
{#if !isAndroid && !syncUrl}
  <p class="hint">Pair from the Android or PC app.</p>
{/if}

{#if conflictsShown > 0 && card.act !== 'conflicts'}
  <div class="p-group">
    <button class="p-row" onclick={openConflicts}>
      <span class="p-k"><span>Conflicts</span><span class="p-sub">Edited on two devices. Pick which to keep.</span></span>
      <span class="p-v"><span class="badge">{conflictsShown}</span></span>
      <span class="chev">{@html I.chev}</span>
    </button>
  </div>
{/if}

{#if syncUrl && (others.length || isAndroid)}
  <div class="p-sec" role="heading" aria-level="2">Other devices</div>
  <div class="p-group">
    {#each others as d (d.id)}
      <div class="p-row dev">
        <span class="ava" aria-hidden="true">{d.device.trim().charAt(0).toUpperCase() || '?'}</span>
        <span class="p-k">
          <span>{d.device}</span>
          <span class="p-sub seen"><span class="p-dot" class:fresh={recent(d.lastSeen)}></span>Last change {timeAgo(d.lastSeen)}</span>
        </span>
      </div>
    {/each}
    {#if isAndroid}
      <button class="p-row acc" onclick={openConnect}>
        <span class="ri">{@html I.plus}</span>
        <span class="p-k"><span>Connect to my computer</span></span>
      </button>
    {/if}
  </div>
{/if}

<div class="p-sec" role="heading" aria-level="2">This {here}</div>
<div class="p-group">
  <button class="p-row" aria-label="Name, {deviceName}" onclick={openRename}>
    <span class="ri">{@html I.pen}</span>
    <span class="p-k"><span>Name</span></span>
    <span class="p-v set name">{deviceName}</span>
    <span class="chev">{@html I.chev}</span>
  </button>
  {#if syncUrl}
  <button class="p-row" role="switch" aria-checked={syncEnabled} onclick={toggleSyncEnabled}>
    <span class="ri">{@html I.sync}</span>
    <span class="p-k"><span>Sync this {here}</span><span class="p-sub">Off keeps everything here only</span></span>
    <span class="p-sw" class:on={syncEnabled}></span>
  </button>
  {/if}
</div>

<div class="p-sec" role="heading" aria-level="2">Advanced</div>
<div class="p-group">
  <button class="p-row" onclick={() => push({ k: 'set', page: 'server' })}>
    <span class="ri">{@html I.server}</span>
    <span class="p-k"><span>Use my own server</span><span class="p-sub">{ownServer ? 'In use' : 'Instead of the computer'}</span></span>
    <span class="chev">{@html I.chev}</span>
  </button>
</div>

{#if showRename}
  {#key renameSession}
    <Sheet title="Device name" onclose={() => showRename = false}>
      {#snippet children({ close })}
            <!-- svelte-ignore a11y_autofocus -->
        <input class="p-fld" bind:value={nameDraft} aria-label="Device name" autofocus enterkeyhint="done"
          onkeydown={(e) => { if (e.key === 'Enter') saveName(close); }} />
        <p class="p-say">Shown on this device's edits.</p>
        <button class="p-go" onclick={() => saveName(close)}>Save</button>
                {/snippet}
        </Sheet>
  {/key}
{/if}

<!-- Sheets sit below ConfirmDialog (z 700) so "Keep this" can confirm on top. -->
<div class="under">
  {#if showConnect}
    {#key connectSession}
      <Sheet title={pairSuccessName ? '' : 'Connect to my computer'} label="Connect to my computer" onclose={onConnectClosed}>
        {#snippet children({ close })}
                <div class="sh">
            {#if isAndroid}
              {#if pairSuccessName}
                <div class="joined">
                  <span class="tick">{@html I.check}</span>
                  <h2>Connected to {pairSuccessName}</h2>
                  <p class="p-say">Your tasks are syncing now.</p>
                </div>
                <button class="p-go" onclick={close}>Done</button>
              {:else if !typing}
                <ol class="steps">
                  <li><span>Open Offlog on your computer</span></li>
                  <li><span>Go to <b>Settings</b>, then <b>Sync</b></span></li>
                  <li><span>Click <b>Connect a phone</b> to see the code</span></li>
                </ol>
                {#if pairingError}<p class="warn">{pairingError}</p>{/if}
                <button class="p-go" onclick={openScan} disabled={scanBusy}>{scanBusy ? 'Connecting…' : 'Scan the code'}</button>
                <button class="p-tbtn wide" onclick={typeInstead} disabled={scanBusy}>Type it instead</button>
              {:else if !selectedHost}
                <p class="p-say">Choose your computer, then type the code it shows.</p>
                <button class="p-go" onclick={startDeviceScan} disabled={$isScanning}>
                  {$isScanning ? 'Looking for your computer…' : 'Look again'}
                </button>
                {#if $discoveredHosts.length}
                  <div class="p-group">
                    {#each $discoveredHosts as host (host.uuid)}
                      <button class="p-row" onclick={() => { selectedHost = host; stopScan(); }}>
                        <span class="p-k"><span>{host.name}</span></span><span class="p-v set">Connect</span>
                      </button>
                    {/each}
                  </div>
                {/if}
                {#if scanFoundNothing}
                  <p class="warn">No computer found. Open Offlog there, turn on Sync, and use the same Wi-Fi on both. Scanning the code may still work.</p>
                {/if}
              {:else}
                <p class="p-say">Type the code shown on {selectedHost.name}. Capitals and dashes don't matter.</p>
                <input class="p-fld" bind:value={pairingCode} placeholder="K7P2-9XQM-R4" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="16" disabled={pairingBusy} aria-label="Pairing code" />
                {#if pairingError}<p class="warn">{pairingError}</p>{/if}
                <button class="p-go" onclick={submitPairingCode} disabled={pairingBusy || !isPairingCodeComplete(pairingCode)}>
                  {pairingBusy ? 'Connecting…' : 'Connect'}
                </button>
                <button class="p-tbtn wide" onclick={() => { selectedHost = null; pairingCode = ''; pairingError = ''; pairingFailCount = 0; }} disabled={pairingBusy}>Cancel</button>
              {/if}
            {/if}
          </div>
                      {/snippet}
            </Sheet>
    {/key}
  {/if}

  {#if showScan}
    {#key scanSession}
      <ScanCode ondone={(v) => onScanDone(v)} />
    {/key}
  {/if}

  {#if showConflicts}
    {#key conflictsSession}
      <Sheet bind:this={conflictSheet} title="Conflicts" onclose={() => showConflicts = false}>
        <div class="sh">
          <div class="crow">
            <span class="cmeta">
              {#if loadingConflicts}Loading…
              {:else if conflictList.length}{conflictList.length} item{conflictList.length === 1 ? '' : 's'} edited on two devices
              {:else}{conflictCount} conflict{conflictCount === 1 ? '' : 's'}{/if}
            </span>
            <button class="p-tbtn" onclick={loadConflicts} disabled={loadingConflicts}>Refresh</button>
          </div>
          {#each conflictList as c (c.docId)}
            <div class="p-group conflict">
              <div class="ctitle">{conflictSubject(c).name}{#if conflictSubject(c).kind}{' '}<span class="ctype">({conflictSubject(c).kind})</span>{/if}</div>
              <div class="cnote">
                {#if c.differing.length}
                  Differs in {conflictFields(c.differing).map(conflictFieldLabel).join(', ')}. Keeping one discards the other{c.versions.length > 2 ? 's' : ''}.
                {:else}
                  Same on every device. Keep either.
                {/if}
              </div>
              {#each c.versions as v (v.rev || 'current')}
                <div class="cver">
                  <div class="crow">
                    <span class="cmeta">
                      {v.doc.source ?? 'Unknown device'}{v.doc.source === deviceName ? ' (this device)' : ''}{v.isCurrent ? ' · shown now' : ''}{v.isNewest ? ' · newest' : ''}
                      · {fmtLastSynced(String(v.doc.updated_at ?? v.doc.created_at ?? ''), $today)}
                    </span>
                    <button class="p-tbtn" onclick={() => resolve(c, v)} aria-label="Keep this: {conflictSubject(c).name}, from {v.doc.source ?? 'Unknown device'}">Keep this</button>
                  </div>
                  {#each conflictFields(c.differing) as f}
                    <div class="cfield"><span class="cfname">{conflictFieldLabel(f)}</span><span>{#if f === 'color' && typeof v.doc[f] === 'string'}<i class="cswatch" style:background={v.doc[f]}></i>{/if}{fmtConflictValue(f, v.doc[f], conflictFieldNames, statusNamesOf($projects), placeNamesOf([...$projects, ...$spaces]))}</span></div>
                  {/each}
                </div>
              {/each}
            </div>
          {/each}
        </div>
      </Sheet>
    {/key}
  {/if}
</div>

<style>
  .cswatch { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
  .card { background: var(--surface); border-radius: 20px; box-shadow: var(--p-shadow); padding: 22px 18px 18px; margin-bottom: 14px; text-align: center; }
  .pair { display: flex; align-items: flex-start; justify-content: center; gap: 4px; margin-bottom: 16px; }
  .end { display: flex; flex-direction: column; align-items: center; flex: 1 1 0; max-width: 150px; min-width: 0; font-size: var(--p-fs-s); color: var(--faint); text-align: center; }
  /* Device names run long ("Galaxy S24 Ultra"): two balanced lines before
     any ellipsis. */
  .end b { margin-top: 8px; font-size: var(--p-fs-m); font-weight: 600; color: var(--text); max-width: 100%; overflow: hidden; overflow-wrap: anywhere; text-wrap: balance;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
  .circ { width: 60px; height: 60px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .me .circ { color: var(--on-accent); background: var(--accent); }
  .circ :global(svg.i) { width: 26px; height: 26px; }
  .link { flex: 1; max-width: 76px; height: 3px; border-radius: 2px; margin-top: 29px; position: relative; background: var(--border-strong); }
  .link i { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 26px; height: 26px; border-radius: 50%; border: 3px solid var(--surface);
    display: flex; align-items: center; justify-content: center; font-style: normal; font-weight: 800; font-size: 14px; color: var(--on-accent); background: var(--border-strong); }
  .link i :global(svg.i) { width: 14px; height: 14px; stroke-width: 3; }
  .ok .link, .ok .link i { background: var(--success-mark); }
  .bad .link { background: repeating-linear-gradient(90deg, var(--danger) 0 6px, transparent 6px 11px); }
  .bad .link i { background: var(--danger); }
  .idle .link { background: repeating-linear-gradient(90deg, var(--border-strong) 0 6px, transparent 6px 11px); }
  .idle .link i { display: none; }
  .attn .link, .attn .link i { background: var(--due-soon-ink); }
  .attn .link i { color: var(--surface); }
  .card h2 { margin: 0; font-size: 19px; font-weight: 700; }
  .card p { margin: 4px 0 16px; font-size: var(--p-fs-m); color: var(--muted); line-height: 1.45; }
  .card p.refused { margin-top: -8px; color: var(--due-soon-ink); }
  .cbtn { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; min-height: 48px; padding: 8px 16px; text-align: center; border: 0; border-radius: 12px; cursor: pointer;
    font: inherit; font-size: var(--p-fs-l); font-weight: 700; color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 12%, var(--surface)); }
  .cbtn.solid { color: var(--bg); background: var(--text); }
  .cbtn:disabled { opacity: .5; cursor: default; }
  .ri, .ava { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); background: var(--col-bg); }
  .ava { border-radius: 50%; font-weight: 700; font-size: var(--p-fs-m); }
  .acc .ri { color: var(--accent-ink); background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .seen { display: flex; align-items: center; gap: 6px; }
  .seen .p-dot { background: var(--border-strong); }
  .seen .p-dot.fresh { background: var(--success-mark); }
  .chev { display: flex; color: var(--faint); }
  .p-row > .p-k + .chev { margin-left: auto; }
  .p-v + .chev { margin-left: -6px; }
  /* A long device name ellipsizes before the label beside it wraps word by word. */
  .name { max-width: 40%; overflow: hidden; text-overflow: ellipsis; display: block; }
  .badge {
    font-size: var(--p-fs-xs); font-weight: 700; background: var(--due-soon-bg); color: var(--due-soon-ink);
    min-width: 22px; height: 22px; padding: 0 6px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center;
  }
  .dev { cursor: default; }
  .p-row.dev:active { background: none; }
  .hint { font-size: var(--p-fs-s); color: var(--faint); margin: -6px 4px 14px; }
  .warn { margin: 0 0 14px; color: var(--due-soon-ink); background: var(--due-soon-bg); padding: 12px 14px; border-radius: 12px; font-size: var(--p-fs-m); }

  .under :global(.psheet-scrim) { z-index: 650; }
  .under :global(div.psheet) { z-index: 651; }
  .sh { display: flex; flex-direction: column; gap: 10px; padding-bottom: 4px; }
  .sh .p-say, .sh .p-fld, .sh .p-group, .sh .warn { margin-bottom: 0; }
  .wide { width: 100%; }
  /* Not .ok: the card carries its tone as a class, and .ok is one. */
  .steps { margin: 0 0 6px; padding: 0; list-style: none; counter-reset: s; display: flex; flex-direction: column; gap: 10px; font-size: var(--p-fs-m); color: var(--muted); }
  .steps li { counter-increment: s; display: grid; grid-template-columns: 26px 1fr; gap: 12px; align-items: center; }
  .steps li::before { content: counter(s); height: 26px; line-height: 26px; border-radius: 50%; text-align: center; font-size: var(--p-fs-s); font-weight: 700; color: var(--text); background: color-mix(in srgb, var(--text) 10%, transparent); }
  .steps b { color: var(--text); font-weight: 600; }
  .joined { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 4px 0 6px; text-align: center; }
  .joined h2 { margin: 8px 0 0; font-size: var(--p-fs-xl); font-weight: 700; overflow-wrap: anywhere; }
  .tick { width: 72px; height: 72px; border-radius: 50%; display: grid; place-items: center; background: var(--success); color: var(--ink-fixed-dark); }
  .tick :global(svg.i) { width: 38px; height: 38px; }
  .crow { display: flex; align-items: center; gap: 10px; }
  .cmeta { flex: 1; min-width: 0; font-size: var(--p-fs-s); color: var(--muted); }
  .conflict { padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
  .ctitle { font-weight: 600; font-size: var(--p-fs-m); overflow-wrap: anywhere; }
  .ctype { font-weight: 400; color: var(--faint); }
  .cnote { font-size: var(--p-fs-s); color: var(--muted); }
  .cver { border-top: 1px solid var(--border); padding-top: 6px; display: flex; flex-direction: column; gap: 3px; }
  .cfield { display: flex; gap: 8px; font-size: var(--p-fs-s); line-height: 1.45; }
  .cfname { color: var(--faint); min-width: 6rem; flex-shrink: 0; }
  .cfield span:last-child { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
