<script lang="ts">
  // The phone's Notifications page: the settings people use first, a set-up card
  // only while Android is in the way, and the off switch last. Times open
  // the app's own time sheet.
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import { fmtTime } from '../../utils';
  import type { QuietHours } from '../../../config';
  import { requestPermission, permissionState, exactAlarmState, requestExactAlarmPermission } from '../../notifications';
  import { focusCardEnabled, switchFocusCard } from '../../focusCard';
  import { showError } from '../../store';
  import TimeSheet from './TimeSheet.svelte';

  interface Props {
    isAndroid: boolean;
    notificationsEnabled: boolean;
    toggleNotificationsEnabled: () => void;
    defaultReminderTime: string;
    saveDefaultReminderTime: (time: string) => void;
    quietHours: QuietHours;
    saveQuietHours: (patch: Partial<QuietHours>) => void;
  }

  let {
    isAndroid,
    notificationsEnabled,
    toggleNotificationsEnabled,
    defaultReminderTime,
    saveDefaultReminderTime,
    quietHours,
    saveQuietHours
  }: Props = $props();

  async function toggleFocusCard() {
    try {
      if (!await switchFocusCard(!$focusCardEnabled)) showError('Allow notifications for Offlog first, in Android settings.');
    } catch { showError('Could not change the lock screen. Please try again.'); }
  }

  const timeLabel = (hhmm: string) => fmtTime(new Date(`1970-01-01T${hhmm}`));

  // The time sheet calls closeOnBack(), so it mounts behind a {#key} bumped
  // on every open.
  type Which = 'default' | 'start' | 'end';
  let editing = $state.raw<Which | null>(null), timeSession = $state(0);
  const TITLES: Record<Which, string> = { default: 'Default time', start: 'Quiet from', end: 'Quiet until' };
  function openTime(w: Which) { timeSession++; editing = w; }
  function current(w: Which) { return w === 'default' ? defaultReminderTime : w === 'start' ? quietHours.start : quietHours.end; }
  function picked(w: Which, v: string) {
    if (w === 'default') saveDefaultReminderTime(v);
    else saveQuietHours(w === 'start' ? { start: v } : { end: v });
  }
</script>

              <!-- The phone's Notifications page: the main switch first, then a
                   fix-it row only when Android is in the way. -->
              <div class="setting-group">
                <div class="setting-row">
                  <span class="setting-label">Remind me about tasks</span>
                  <button class="toggle-btn" class:on={notificationsEnabled} onclick={toggleNotificationsEnabled} aria-label="Remind me about tasks" role="switch" aria-checked={notificationsEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint compact-hint">{notificationsEnabled ? 'Turn off to keep Offlog silent. Your reminder times stay on the tasks.' : 'Offlog is silent. Turn on to get your reminders again.'}</p>
              </div>

              {#if notificationsEnabled}
                <!-- Both Android steps in one card, each ticked off when done, so
                     fixing one never looks like being asked again. Gone once
                     both are done. -->
                {#if $permissionState !== 'granted' || (isAndroid && $exactAlarmState === 'denied')}
                  <div class="setting-group setup">
                    <span class="setting-label">Set up reminders</span>
                    <p class="setting-hint compact-hint">{isAndroid ? 'Two quick steps so reminders reach you on time.' : 'One step so reminders reach you.'}</p>
                    <div class="setting-row step" class:done={$permissionState === 'granted'}>
                      <span class="tick" aria-hidden="true">{$permissionState === 'granted' ? '✓' : '1'}</span>
                      <span class="setting-label">Let reminders pop up
                        <span class="perm-state" class:warn={$permissionState === 'denied'}>{$permissionState === 'granted' ? 'Done' : $permissionState === 'denied' ? 'Android is blocking them right now' : 'Android asks you once'}</span>
                      </span>
                      {#if $permissionState !== 'granted' && $permissionState !== 'unsupported'}<button class="export-btn" onclick={() => requestPermission()}>Allow</button>{/if}
                    </div>
                    {#if isAndroid}
                      <div class="setting-row step" class:done={$exactAlarmState !== 'denied'}>
                        <span class="tick" aria-hidden="true">{$exactAlarmState !== 'denied' ? '✓' : '2'}</span>
                        <span class="setting-label">On the exact minute
                          <span class="perm-state">{$exactAlarmState !== 'denied' ? 'Done' : 'Otherwise Android may deliver them a few minutes late'}</span>
                        </span>
                        {#if $exactAlarmState === 'denied'}<button class="export-btn" onclick={() => requestExactAlarmPermission()}>Turn on</button>{/if}
                      </div>
                    {/if}
                  </div>
                {/if}

                <div class="setting-group">
                  <button class="setting-row time-row" onclick={() => openTime('default')}>
                    <span class="setting-label">Default time</span>
                    <span class="setting-value">{timeLabel(defaultReminderTime)}</span>
                  </button>
                  <p class="setting-hint compact-hint">Used when a reminder follows a task's due date.</p>
                </div>

                <div class="setting-group">
                  <div class="setting-row">
                    <span class="setting-label">Quiet hours</span>
                    <button class="toggle-btn" class:on={quietHours.enabled} onclick={() => saveQuietHours({ enabled: !quietHours.enabled })} aria-label="Quiet hours" role="switch" aria-checked={quietHours.enabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  {#if quietHours.enabled}
                    <div class="reveal-wrap" in:slide={revealIn} out:slide={revealOut}>
                      <button class="setting-row time-row" onclick={() => openTime('start')}>
                    <span class="setting-label">From</span>
                    <span class="setting-value">{timeLabel(quietHours.start)}</span>
                  </button>
                      <button class="setting-row time-row" onclick={() => openTime('end')}>
                    <span class="setting-label">To</span>
                    <span class="setting-value">{timeLabel(quietHours.end)}</span>
                  </button>
                      <p class="setting-hint" role="status">{quietHours.start === quietHours.end ? 'Start and end are the same, so no reminder is held back.' : 'Reminders in this window wait until it ends.'}</p>
                    </div>
                  {:else}
                    <p class="setting-hint compact-hint">No reminders at night, for example.</p>
                  {/if}
                </div>
              {/if}

              {#if isAndroid}
                <div class="setting-group">
                  <div class="setting-row">
                    <span class="setting-label">Focus on the lock screen</span>
                    <button class="toggle-btn" class:on={$focusCardEnabled} onclick={toggleFocusCard} aria-label="Focus on the lock screen" role="switch" aria-checked={$focusCardEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  <p class="setting-hint compact-hint">{$focusCardEnabled ? "Your Focus tasks show there until they're done." : 'Turn on to see your Focus tasks there and finish them without opening Offlog.'}</p>
                </div>
              {/if}

{#if editing}
  {#key timeSession}
    <TimeSheet title={TITLES[editing]} value={current(editing)} onpick={(v) => editing && picked(editing, v)} onclose={() => (editing = null)} />
  {/key}
{/if}
