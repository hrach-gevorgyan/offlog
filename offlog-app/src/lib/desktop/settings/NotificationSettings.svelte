<script lang="ts">
  import { slide } from 'svelte/transition';
  import { revealIn, revealOut } from '../../motion';
  import TimePicker from '../TimePicker.svelte';
  import type { QuietHours } from '../../../config';
  import { requestPermission, permissionState, exactAlarmState, requestExactAlarmPermission } from '../../notifications';

  interface Props {
    isAndroid: boolean;
    isTauri: boolean;
    notificationsEnabled: boolean;
    toggleNotificationsEnabled: () => void;
    defaultReminderTime: string;
    saveDefaultReminderTime: (time: string) => void;
    quietHours: QuietHours;
    saveQuietHours: (patch: Partial<QuietHours>) => void;
  }

  let {
    isAndroid,
    isTauri,
    notificationsEnabled,
    toggleNotificationsEnabled,
    defaultReminderTime,
    saveDefaultReminderTime,
    quietHours,
    saveQuietHours
  }: Props = $props();

  // A permission is only worth a card while something is missing.
  let missing = $derived($permissionState !== 'granted' || (isAndroid && $exactAlarmState === 'denied'));
</script>

              <div class="setting-group">
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Task reminders</span><span class="setting-hint">{notificationsEnabled ? 'Turn off to keep Offlog silent.' : 'Offlog is silent. Your reminder times stay on the tasks.'}</span></span>
                  <button class="toggle-btn" class:on={notificationsEnabled} onclick={toggleNotificationsEnabled} aria-label="Toggle task reminders" role="switch" aria-checked={notificationsEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
              </div>

              {#if notificationsEnabled}
              <div class="reveal-wrap" in:slide={revealIn} out:slide={revealOut}>
              {#if missing}
                <div class="setting-group">
                  {#if $permissionState !== 'granted'}
                    <div class="setting-row">
                      <span class="set-text"><span class="setting-label">{$permissionState === 'denied' ? 'Notifications are blocked' : $permissionState === 'unsupported' ? 'Not supported in this browser' : 'Let reminders pop up'}</span>
                        {#if $permissionState === 'denied'}<span class="setting-hint">{isTauri ? 'Allow Offlog in Windows Settings → Notifications.' : 'Allow them for this site in your browser settings.'}</span>{/if}</span>
                      {#if $permissionState !== 'unsupported'}<button class="export-btn" onclick={() => requestPermission()}>{isTauri && $permissionState === 'denied' ? 'Check again' : 'Enable'}</button>{/if}
                    </div>
                  {/if}
                  {#if isAndroid && $exactAlarmState === 'denied'}
                    <div class="setting-row">
                      <span class="set-text"><span class="setting-label">On the exact minute</span><span class="setting-hint">Without Android's "Alarms & reminders", they come a few minutes late.</span></span>
                      <button class="export-btn" onclick={() => requestExactAlarmPermission()}>Enable</button>
                    </div>
                  {/if}
                </div>
              {/if}

              <div class="setting-group">
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Default time</span><span class="setting-hint">When a reminder follows a task's due date.</span></span>
                  <TimePicker value={defaultReminderTime} label="Default reminder time" onchange={saveDefaultReminderTime} />
                </div>
                <div class="setting-row">
                  <span class="set-text"><span class="setting-label">Quiet hours</span><span class="setting-hint">Reminders wait until they end.</span></span>
                  <button class="toggle-btn" class:on={quietHours.enabled} onclick={() => saveQuietHours({ enabled: !quietHours.enabled })} aria-label="Toggle quiet hours" role="switch" aria-checked={quietHours.enabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if quietHours.enabled}
                  <div class="setting-row" in:slide={revealIn} out:slide={revealOut}>
                    <span class="set-text"><span class="setting-label">From</span></span>
                    <TimePicker value={quietHours.start} label="Quiet hours start" placement="up" onchange={(v) => saveQuietHours({ start: v })} />
                    <span class="setting-hint">to</span>
                    <TimePicker value={quietHours.end} label="Quiet hours end" placement="up" onchange={(v) => saveQuietHours({ end: v })} />
                    {#if quietHours.start === quietHours.end}<p class="setting-hint setting-hint-warn" role="status">Start and end are the same, so no reminder is held back.</p>{/if}
                  </div>
                {/if}
              </div>
              </div>
              {/if}
