<script lang="ts">
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { scrimIn, scrimOut, dialogIn, dialogOut, exitMs } from '../motion';
  import { getDeviceName, setDeviceName, isNativePlatform, isTauri, getSyncUrl, getWeekStartsMonday, setWeekStartsMonday, getTimeFormat24h, setTimeFormat24h } from '../../config';
  import { getThemeMode, setThemeMode, type ThemeMode } from '../theme';
  import { permissionState, requestPermission } from '../notifications';
  import { trapFocus } from '../focusTrap';
  import { MARK_PATHS } from '../shared/mark';

  interface Props {
    onclose?: () => void;
    onsetupSync?: () => void;
  }

  let { onclose, onsetupSync }: Props = $props();
  // Svelte does not run intro transitions on a component's own root elements
  // when the component itself is being created -- and every panel here is
  // created by a parent's {#if}. Without the gate below no modal animates,
  // however carefully its preset is tuned. Gating the
  // markup on a flag set in onMount() makes the elements the product of an
  // UPDATE inside this component, which is what Svelte animates.
  // See docs/motion.md.
  let __introReady = $state(false);
  onMount(() => { __introReady = true; });

  // 'setupSync' fires only from the last step's "Set up sync" button —
  // App.svelte uses it to open Settings straight into the Sync tab.
  // 'close' fires whenever the flow actually ends (Skip on step 1 or the
  // sync step, Done on the prefs step when sync isn't offered).

  // Pre-filled with the same auto-generated default Settings shows
  // ("PC" / "Android phone"), so saving unchanged is a no-op.
  let name = $state.raw(getDeviceName());

  // Sync is offered once here, rather than via a standing button
  // elsewhere. Only meaningful on native: desktop/web always have a
  // default sync URL (config.ts's DEFAULT_SYNC_URL), so "not configured"
  // is a native-only state.
  const offerSync = isNativePlatform() && !getSyncUrl();

  // Step 2 is a quick-preferences screen (theme/week-start/time-format +
  // a notification-permission ask) duplicating controls SettingsPanel
  // also exposes, shown on every platform. Sync is offered last, as step
  // 3, so choosing "Set up sync" — which hands off to full Settings —
  // never skips past prefs that were still ahead of it.
  let step = $state<1 | 2 | 3>(1);

  let themeMode = $state.raw<ThemeMode>(getThemeMode());
  function selectThemeMode(mode: ThemeMode) {
    themeMode = mode;
    setThemeMode(mode);
  }
  let weekStartsMonday = $state.raw(getWeekStartsMonday());
  function setWeekStart(monday: boolean) {
    weekStartsMonday = monday;
    setWeekStartsMonday(monday);
  }
  let timeFormat24h = $state.raw(getTimeFormat24h());
  function setTimeFormat(is24h: boolean) {
    timeFormat24h = is24h;
    setTimeFormat24h(is24h);
  }

  // Step 1's "Skip" leaves the whole flow, not just that step.
  //
  // Hide the markup first and tell the parent only once the outro has played:
  // the parent's {#if} destroys this component the instant it hears, which
  // would cut the exit off before its first frame. Duration read here, at
  // close time, so Reduce Motion is honoured.
  function dismiss() {
    __introReady = false;
    setTimeout(() => onclose?.(), exitMs.medium);
  }

  function next() {
    setDeviceName(name);
    step = 2;
  }

  // Prefs' "Done" advances to the sync offer when there is one, otherwise
  // ends the flow.
  function finishPrefs() {
    if (offerSync) { step = 3; } else { dismiss(); }
  }

  function setupSync() {
    onsetupSync?.();
  }

  // Mirrors each step's own decline button, so Escape/scrim-click never
  // does something more drastic than the visible control would.
  function decline() {
    if (step === 1) { dismiss(); }
    else if (step === 2) { finishPrefs(); }
    else { dismiss(); }
  }

  function onWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); decline(); }
    // A focused button (Skip) answers Enter itself.
    if (e.key === 'Enter' && step === 1 && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); next(); }
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if __introReady}
<div class="prompt-scrim" onclick={(e) => { if (e.target === e.currentTarget) decline(); }} in:fade={scrimIn} out:fade={scrimOut}></div>
{#if step === 1}
  <div class="prompt-panel" role="dialog" aria-modal="true" aria-labelledby="prompt-title" use:trapFocus in:dialogIn out:dialogOut>
    <div class="prompt-head"><svg class="prompt-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="prompt-title" id="prompt-title">What should we call this device?</p></div>
    <p class="prompt-hint">Shown next to your changes when you sync. You can change it in Settings.</p>
    <!-- svelte-ignore a11y_autofocus -->
    <input class="prompt-input" bind:value={name} placeholder="PC" autofocus enterkeyhint="done" />
    <div class="prompt-actions">
      <button class="skip-btn" onclick={dismiss}>Skip</button>
      <button class="save-btn" onclick={next}>Next</button>
    </div>
  </div>
{:else if step === 2}
  <div class="prompt-panel" role="dialog" aria-modal="true" aria-labelledby="prompt-title" use:trapFocus in:dialogIn out:dialogOut>
    <div class="prompt-head"><svg class="prompt-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="prompt-title" id="prompt-title">A couple of quick preferences</p></div>
    <p class="prompt-hint">All of this lives in Settings too, whenever you want to change it.</p>

    <div class="pref-row">
      <span class="pref-label">Theme</span>
      <div class="pref-toggle">
        <button class:active={themeMode === 'light'} class:is-selected={themeMode === 'light'} aria-pressed={themeMode === 'light'} onclick={() => selectThemeMode('light')}>Light</button>
        <button class:active={themeMode === 'dark'} class:is-selected={themeMode === 'dark'} aria-pressed={themeMode === 'dark'} onclick={() => selectThemeMode('dark')}>Dark</button>
        <button class:active={themeMode === 'system'} class:is-selected={themeMode === 'system'} aria-pressed={themeMode === 'system'} onclick={() => selectThemeMode('system')}>System</button>
      </div>
    </div>

    <div class="pref-row">
      <span class="pref-label">Week starts on</span>
      <div class="pref-toggle">
        <button class:active={!weekStartsMonday} class:is-selected={!weekStartsMonday} aria-pressed={!weekStartsMonday} onclick={() => setWeekStart(false)}>Sunday</button>
        <button class:active={weekStartsMonday} class:is-selected={weekStartsMonday} aria-pressed={weekStartsMonday} onclick={() => setWeekStart(true)}>Monday</button>
      </div>
    </div>

    <div class="pref-row">
      <span class="pref-label">Time format</span>
      <div class="pref-toggle">
        <button class:active={!timeFormat24h} class:is-selected={!timeFormat24h} aria-pressed={!timeFormat24h} onclick={() => setTimeFormat(false)}>12h</button>
        <button class:active={timeFormat24h} class:is-selected={timeFormat24h} aria-pressed={timeFormat24h} onclick={() => setTimeFormat(true)}>24h</button>
      </div>
    </div>

    {#if $permissionState !== 'granted' && $permissionState !== 'unsupported'}
      <div class="pref-row">
        <span class="pref-label-group">
          <span class="pref-label">Notifications</span>
          <span class="pref-sublabel">
            {#if $permissionState === 'denied'}
              {isTauri() ? 'Allow Offlog in Windows Settings → Notifications.' : isNativePlatform() ? 'Allow Offlog in Android settings.' : 'Allow them for this site in your browser settings.'}
            {:else}
              Needed for reminders to fire
            {/if}
          </span>
        </span>
        <button class="notif-btn" onclick={() => requestPermission()}>{isTauri() && $permissionState === 'denied' ? 'Check again' : 'Enable'}</button>
      </div>
    {/if}

    <div class="prompt-actions">
      <button class="save-btn" onclick={finishPrefs}>Done</button>
    </div>
  </div>
{:else}
  <div class="prompt-panel" role="dialog" aria-modal="true" aria-labelledby="prompt-title" use:trapFocus in:dialogIn out:dialogOut>
    <div class="prompt-head"><svg class="prompt-mark" viewBox="0 0 1024 1024" aria-hidden="true">{#each MARK_PATHS as d}<path {d} />{/each}</svg><p class="prompt-title" id="prompt-title">Sync across your devices?</p></div>
    <p class="prompt-hint">
      Offlog can keep this device in sync with your other phones or a PC running the Offlog desktop app — everything stays local, there's no account or cloud involved. If you'd rather use this device on its own, that's the default and nothing else needs to change.
    </p>
    <p class="prompt-hint">You can always set this up later from Settings → Sync.</p>
    <div class="prompt-actions">
      <button class="skip-btn" onclick={dismiss}>Skip</button>
      <button class="save-btn" onclick={setupSync}>Set up sync</button>
    </div>
  </div>
{/if}
{/if}

<style>
  .prompt-scrim {
    position: fixed; inset: 0; background: rgba(0,0,0,.45);
    z-index: 700;
  }

  .prompt-panel {
    position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);
    z-index: 701; width: min(360px, 90vw);
    background: var(--surface); border: 1px solid var(--glass-edge); border-radius: var(--r-xl);
    box-shadow: inset 0 1px 0 var(--glass-hi), var(--elev-3);
    padding: 24px;
  }

  /* The same head as the update window: the mark beside the title. */
  .prompt-head { display: flex; align-items: center; gap: 14px; margin: 0 0 12px; }
  .prompt-mark { width: 34px; height: 34px; flex-shrink: 0; fill: var(--accent); }
  .prompt-title { margin: 0; font-size: var(--fs-l); font-weight: 600; color: var(--text); }
  .prompt-hint { margin: 0 0 .9rem; font-size: var(--fs-s); color: var(--muted); line-height: 1.5; }
  .prompt-input {
    width: 100%; box-sizing: border-box; padding: .5rem .7rem; margin-bottom: 1.2rem;
    border-radius: var(--radius-sm); border: 1px solid transparent;
    background: var(--field-bg); color: var(--text); font-size: var(--fs-l);
  }
  .prompt-input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }

  .prompt-actions { display: flex; justify-content: flex-end; gap: .6rem; margin-top: .3rem; }
  .skip-btn, .save-btn {
    padding: .5rem 1rem; border-radius: var(--radius-sm); font-size: var(--fs-m); font-weight: 600; cursor: pointer;
    border: 1px solid transparent; background: var(--field-bg); color: var(--text);
    transition: background var(--dur-hover) var(--ease-hover), opacity var(--dur-hover) var(--ease-hover);
  }
  .skip-btn:hover { background: var(--hover); }
  .save-btn { background: var(--text); border-color: var(--text); color: var(--bg); }
  .save-btn:hover { opacity: .88; }

  .pref-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: .85rem; gap: .6rem; }
  .pref-label { font-size: var(--fs-m); color: var(--text); font-weight: 600; }
  .pref-label-group { display: flex; flex-direction: column; gap: .15rem; }
  .pref-sublabel { font-size: var(--fs-s); color: var(--muted); font-weight: 400; }
  .pref-toggle { display: flex; background: var(--col-bg); border-radius: var(--r-m); padding: 3px; gap: 2px; flex-shrink: 0; }
  .pref-toggle button {
    padding: .35rem .65rem; font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    border: none; border-radius: var(--r-s); background: transparent; color: var(--muted);
  }
  .pref-toggle button.active { background: var(--surface); color: var(--text); }
  .notif-btn {
    padding: .35rem .75rem; border-radius: var(--radius-sm); font-size: var(--fs-s); font-weight: 600; cursor: pointer;
    border: 1px solid var(--accent); background: transparent; color: var(--accent);
    flex-shrink: 0;
  }
  .notif-btn:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }
</style>
