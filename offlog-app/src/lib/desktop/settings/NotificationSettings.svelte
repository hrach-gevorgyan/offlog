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
</script>

              <div class="setting-group">
                                <div class="setting-row">
                  <span class="setting-label">{notificationsEnabled ? 'Task reminders enabled' : 'Task reminders off'}</span>
                  <button class="toggle-btn" class:on={notificationsEnabled} onclick={toggleNotificationsEnabled} aria-label="Toggle task reminders" role="switch" aria-checked={notificationsEnabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint">Off means no reminders at all, whatever the system allows.</p>
              </div>

              {#if notificationsEnabled}
              <div class="reveal-wrap" in:slide={revealIn} out:slide={revealOut}>
              <div class="setting-group">
                <div class="setting-section-title">Permission</div>
                <div class="setting-row">
                  <span class="setting-label">
                    {#if $permissionState === 'granted'}Enabled — task reminders will notify you
                    {:else if $permissionState === 'denied'}Blocked — {isTauri ? 'allow notifications for Offlog in Windows Settings → Notifications' : 'allow notifications for this site in your browser settings'}
                    {:else if $permissionState === 'unsupported'}Not supported in this browser
                    {:else}Not enabled yet{/if}
                  </span>
                  {#if $permissionState !== 'granted' && $permissionState !== 'unsupported'}
                    <button class="export-btn" onclick={() => requestPermission()}>Enable</button>
                  {/if}
                </div>
                {#if isAndroid}
                  <div class="setting-row">
                    <span class="setting-label">
                      {#if $exactAlarmState === 'granted'}Precise timing enabled — reminders fire exactly on time
                      {:else if $exactAlarmState === 'denied'}Not enabled — reminders may arrive a few minutes late
                      {:else}Checking…{/if}
                    </span>
                    {#if $exactAlarmState === 'denied'}
                      <button class="export-btn" onclick={() => requestExactAlarmPermission()}>Enable</button>
                    {/if}
                  </div>
                  <p class="setting-hint">
                    Android's "Alarms & reminders" permission. Without it, reminders still come, a few minutes late.
                  </p>
                {/if}
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Reminder timing</div>
                <label class="field-label">
                  Default "remind me on the due date" time
                  <TimePicker value={defaultReminderTime} label="Default reminder time" onchange={saveDefaultReminderTime} />
                </label>
                <p class="setting-hint">For tasks set to remind on their due date.</p>
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Quiet hours</div>
                <div class="setting-row">
                  <span class="setting-label">Delay reminders until quiet hours end</span>
                  <button class="toggle-btn" class:on={quietHours.enabled} onclick={() => saveQuietHours({ enabled: !quietHours.enabled })} aria-label="Toggle quiet hours" role="switch" aria-checked={quietHours.enabled}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if quietHours.enabled}
                  <div class="setting-row" in:slide={revealIn} out:slide={revealOut}>
                    <span class="setting-label">From</span>
                    <TimePicker value={quietHours.start} label="Quiet hours start" placement="up" onchange={(v) => saveQuietHours({ start: v })} />
                    <span class="setting-label">to</span>
                    <TimePicker value={quietHours.end} label="Quiet hours end" placement="up" onchange={(v) => saveQuietHours({ end: v })} />
                  </div>
                {/if}
                <p class="setting-hint">Reminders due in this window wait until it ends.</p>
              </div>
              </div>
              {/if}
