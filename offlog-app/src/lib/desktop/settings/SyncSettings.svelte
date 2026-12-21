<script lang="ts">
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import { getDeviceId, otherHostsDetected, syncDataSetAside } from '../../../config';
  import { timeAgo } from '../../utils';
  import { syncNow, type ConflictInfo } from '../../db';

  interface Props {
    isAndroid: boolean;
    isTauri: boolean;
    syncEnabled: boolean;
    toggleSyncEnabled: () => void;
    connectionStatus: { text: string; tone: string };
    showConnectModal: boolean;
    showConflictsModal: boolean;
    deviceName: string;
    saveDeviceName: () => void;
    deviceLastSeen: { device: string; lastSeen: string; id: string }[];
    conflictCount: number;
    rejected?: number;
    conflictList: ConflictInfo[];
  }

  let {
    isAndroid,
    isTauri,
    syncEnabled,
    toggleSyncEnabled,
    connectionStatus,
    showConnectModal = $bindable(),
    showConflictsModal = $bindable(),
    deviceName = $bindable(),
    saveDeviceName,
    deviceLastSeen,
    conflictCount,
    rejected = 0,
    conflictList
  }: Props = $props();

  let here = $derived(isAndroid ? 'This phone' : 'This PC');
  // By id too: this device under a name it had before is not another one.
  const myId = getDeviceId();
  // A name alone says "this device" only for an old entry without an id:
  // another phone may share the name.
  let others = $derived(deviceLastSeen.filter(d => d.id !== myId && !(d.id === d.device && d.device === deviceName)));
  let canConnect = $derived(isAndroid || isTauri);
  let syncing = $state(false);
  // How it went shows in the line above, like every other sync.
  async function syncAgain() { syncing = true; try { await syncNow(); } catch { /* shown there */ } finally { syncing = false; } }
  let connectLabel = $derived(isTauri ? 'Connect a phone' : 'Connect to my computer');
</script>

{#snippet phone()}<rect x="7" y="2.8" width="10" height="18.4" rx="2.6"/><path d="M10.8 18.2h2.4"/>{/snippet}
{#snippet monitor()}<rect x="3" y="4" width="18" height="12.5" rx="2.2"/><path d="M8.5 20.5h7M12 16.5v4"/>{/snippet}
{#snippet end(icon: import('svelte').Snippet, name: string, small: string, me: boolean, stack = false)}
  <span class="end" class:me class:stack><span class="circ"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">{@render icon()}</svg></span><b>{name}</b><small>{small}</small></span>
{/snippet}
{#snippet wire()}<span class="link {connectionStatus.tone}" class:paired={others.length > 0}></span>{/snippet}
{#snippet near()}{#if isAndroid}{@render phone()}{:else}{@render monitor()}{/if}{/snippet}
{#snippet far()}{#if isAndroid}{@render monitor()}{:else}{@render phone()}{/if}{/snippet}

              <!-- First, so it stays put while the rest opens and closes under it. -->
              <div class="setting-group">
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">{isAndroid ? 'Sync this phone' : 'Sync this PC'}</span><span class="setting-hint">{syncEnabled ? 'Your devices stay in step over your own Wi-Fi.' : 'Sync is off. Everything stays on this device only.'}</span></span>
                  <button class="toggle-btn" class:on={syncEnabled} onclick={toggleSyncEnabled} aria-label={isAndroid ? 'Sync this phone' : 'Sync this PC'} role="switch" aria-checked={syncEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
              </div>

              {#if conflictCount > 0 || conflictList.length > 0}
                <div class="setting-group">
                  <div class="setting-section-title">Conflicts</div>
                  <button class="link-row link-row-compact" onclick={() => showConflictsModal = true}>
                    <span class="link-row-title">Resolve conflicts</span>
                    <span class="nav-badge">{conflictList.length || conflictCount}</span>
                  </button>
                </div>
              {/if}

              {#if syncEnabled}
              <div class="reveal-wrap" in:slide={revealIn} out:slide={revealOut}>
              <!-- The same picture as the phone's Sync page. -->
              <div class="setting-group hero">
                <!-- Two others stand either side of this one; more become a stack. -->
                <div class="ends" class:three={others.length === 2} aria-hidden="true">
                  {#if others.length === 2}{@render end(far, others[1].device, `Last change ${timeAgo(others[1].lastSeen)}`, false)}{@render wire()}{/if}
                  {@render end(near, deviceName, here, true)}
                  {@render wire()}
                  {#if others.length > 2}
                    {@render end(far, `${others.length} devices`, `Last change ${timeAgo(others[0].lastSeen)}`, false, true)}
                  {:else}
                    {@render end(far, others[0]?.device ?? (isAndroid ? 'Your computer' : 'Your phone'), others[0] ? `Last change ${timeAgo(others[0].lastSeen)}` : 'Not seen yet', false)}
                  {/if}
                </div>
                <!-- "Connected" would only mean this PC's own server while no phone is in sight. -->
                {#if !isTauri || others.length || connectionStatus.tone === 'warn'}
                  <p class="setting-hint state" role="status" class:setting-hint-warn={connectionStatus.tone === 'warn'} class:success-hint={connectionStatus.tone === 'ok'}>{connectionStatus.text}</p>
                {/if}
                <button class="export-btn" onclick={syncAgain} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</button>
                {#if $syncDataSetAside}<p class="setting-hint setting-hint-warn">This PC couldn't open its sync data, so it started it fresh. Your devices are uploading their copies again, and nothing on them was lost. The old data is kept in {$syncDataSetAside}.</p>{/if}
                {#if rejected > 0}<p class="setting-hint setting-hint-warn">Refused {rejected} item{rejected === 1 ? '' : 's'} from the sync server that none of your devices wrote. Nothing was changed.</p>{/if}
                {#if isTauri && $otherHostsDetected.length}
                  <p class="setting-hint setting-hint-warn">
                    Another Offlog host ("{$otherHostsDetected[0].name}") was found on this
                    network. Running two hosts on the same network means they won't share
                    data — make sure every device pairs with only one.
                  </p>
                {/if}
                {#if canConnect && !others.length}
                  <button class="go" onclick={() => showConnectModal = true}>{connectLabel}</button>
                {/if}
              </div>

                <div class="setting-group devices">
                  <div class="setting-section-title">Devices</div>
                  <div class="dev">
                    <input class="dev-name" bind:value={deviceName} placeholder="PC" onblur={saveDeviceName} enterkeyhint="done" aria-label="Name of this device" title="Click to rename"
                      onkeydown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
                    <span class="dev-meta">{here}</span>
                  </div>
                  {#each others as d (d.id)}
                    <div class="dev"><span class="dev-name">{d.device}</span><span class="dev-meta">Last change {timeAgo(d.lastSeen)}</span></div>
                  {/each}
                  {#if canConnect && others.length}
                    <button class="dev add" onclick={() => showConnectModal = true}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>{connectLabel}</button>
                  {:else if !canConnect}
                    <p class="setting-hint">On your phone, open Settings → Sync → Connect to my computer.</p>
                  {/if}
                </div>
              </div>
              {/if}

<style>
  /* Doubled to outrank the panel's own .setting-group. */
  .hero.hero.hero { align-items: center; padding-block: 1.75rem 1.4rem; gap: 1rem; }
  .ends { display: flex; text-align: center; align-items: flex-start; justify-content: center; gap: 12px; }
  .end { width: 150px; display: flex; flex-direction: column; align-items: center; gap: 1px; }
  .circ { width: 64px; height: 64px; margin-bottom: 8px; display: grid; place-items: center; border-radius: 50%; background: var(--sel-fill); color: var(--muted); }
  .me .circ { background: color-mix(in srgb, var(--accent) 20%, transparent); color: var(--accent-ink); }
  .end b { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-m); font-weight: 600; color: var(--text); }
  .end small { font-size: var(--fs-xs); color: var(--faint); }
  /* Dashes until another device has been seen, then a solid line. */
  .link { width: 96px; margin-top: 31px; border-top: 2px dashed color-mix(in srgb, var(--text) 24%, transparent); }
  .three .end { width: 136px; }
  .three .link { width: 64px; }
  .stack .circ { box-shadow: 5px 0 0 -1px var(--glass-solid), 6px 0 0 0 color-mix(in srgb, var(--text) 16%, transparent), 11px 0 0 -2px var(--glass-solid), 12px 0 0 -1px color-mix(in srgb, var(--text) 10%, transparent); }
  .link.paired { border-top-style: solid; }
  .link.paired.ok { border-top-color: var(--success-mark); }
  .state { text-align: center; }
  .go { width: 100%; max-width: 340px; margin-top: .25rem; padding: 10px; border: 0; border-radius: 999px; background: var(--text); color: var(--bg); font: inherit; font-size: var(--fs-m); font-weight: 600; cursor: pointer; transition: opacity var(--dur-hover) var(--ease-hover); }
  .go:hover { opacity: .88; }
  .devices.devices.devices { gap: 0; padding-bottom: .3rem; }
  .dev { display: flex; align-items: center; gap: 12px; min-height: 44px; }
  .dev + .dev { border-top: 1px solid var(--line); }
  .dev-name { flex: 1; min-width: 0; font: inherit; font-size: var(--fs-m); font-weight: 500; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  input.dev-name { padding: 4px 8px; margin-left: -9px; border: 1px solid transparent; border-radius: var(--r-s); background: none; }
  input.dev-name:hover { background: var(--field-bg); }
  input.dev-name:focus { border-color: var(--accent); }
  .dev-meta { flex-shrink: 0; font-size: var(--fs-xs); color: var(--faint); }
  .add { width: 100%; padding: 0; border: 0; background: none; font: inherit; font-size: var(--fs-m); font-weight: 600; color: var(--accent-ink); text-align: left; cursor: pointer; gap: 8px; }
  .add:hover { color: var(--text); }
</style>
