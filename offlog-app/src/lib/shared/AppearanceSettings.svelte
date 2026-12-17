<script lang="ts">
  import { isNativePlatform, setCalendarDots } from '../../config';
  import { calendarDots } from './calendarDots';
  import type { ThemeMode } from '../theme';

  interface Props {
    themeMode: ThemeMode;
    selectThemeMode: (mode: ThemeMode) => void;
    weekStartsMonday: boolean;
    setWeekStart: (monday: boolean) => void;
    timeFormat24h: boolean;
    setTimeFormat: (is24h: boolean) => void;
    highContrast: boolean;
    toggleHighContrast: () => void;
    reduceMotion: boolean;
    toggleReduceMotion: () => void;
    reduceTransparency: boolean;
    toggleReduceTransparency: () => void;
    hapticsEnabled: boolean;
    toggleHaptics: () => void;
    // The phone page drops the hints its labels already make obvious.
    phone?: boolean;
  }

  let {
    themeMode,
    selectThemeMode,
    weekStartsMonday,
    setWeekStart,
    timeFormat24h,
    setTimeFormat,
    highContrast,
    toggleHighContrast,
    reduceMotion,
    toggleReduceMotion,
    reduceTransparency,
    toggleReduceTransparency,
    hapticsEnabled,
    toggleHaptics,
    phone = false
  }: Props = $props();
</script>

              <div class="setting-group">
                <div class="setting-section-title">Display</div>
                <div class="setting-row">
                  <div class="setting-label">Theme</div>
                  <div class="theme-segment" role="radiogroup" aria-label="Theme">
                    {#each (['light', 'dark', 'system'] as ThemeMode[]) as mode}
                      <button
                        class="theme-seg-btn"
                        class:active={themeMode === mode}
                        class:is-selected={themeMode === mode}
                        role="radio"
                        aria-checked={themeMode === mode}
                        onclick={() => selectThemeMode(mode)}
                      >
                        {mode === 'light' ? 'Light' : mode === 'dark' ? 'Dark' : 'System'}
                      </button>
                    {/each}
                  </div>
                </div>
                {#if !phone}<p class="setting-hint">"System" follows your device.</p>{/if}

                <div class="setting-row">
                  <div class="setting-label">Week starts on</div>
                  <div class="theme-segment" role="radiogroup" aria-label="Week starts on">
                    <button
                      class="theme-seg-btn"
                      class:active={!weekStartsMonday}
                      class:is-selected={!weekStartsMonday}
                      role="radio"
                      aria-checked={!weekStartsMonday}
                      onclick={() => setWeekStart(false)}
                    >Sunday</button>
                    <button
                      class="theme-seg-btn"
                      class:active={weekStartsMonday}
                      class:is-selected={weekStartsMonday}
                      role="radio"
                      aria-checked={weekStartsMonday}
                      onclick={() => setWeekStart(true)}
                    >Monday</button>
                  </div>
                </div>
                {#if !phone}<p class="setting-hint">For Agenda's month grid and "this week".</p>{/if}

                <div class="setting-row">
                  <div class="setting-label">Calendar dots</div>
                  <div class="theme-segment" role="radiogroup" aria-label="Calendar dots">
                    <button
                      class="theme-seg-btn"
                      class:active={$calendarDots === 'priority'}
                      class:is-selected={$calendarDots === 'priority'}
                      role="radio"
                      aria-checked={$calendarDots === 'priority'}
                      onclick={() => setCalendarDots('priority')}
                    >Priority</button>
                    <button
                      class="theme-seg-btn"
                      class:active={$calendarDots === 'space'}
                      class:is-selected={$calendarDots === 'space'}
                      role="radio"
                      aria-checked={$calendarDots === 'space'}
                      onclick={() => setCalendarDots('space')}
                    >Space</button>
                  </div>
                </div>
                {#if !phone}<p class="setting-hint">Space uses each space's color from Organize.</p>{/if}

                <div class="setting-row">
                  <div class="setting-label">Time format</div>
                  <div class="theme-segment" role="radiogroup" aria-label="Time format">
                    <button
                      class="theme-seg-btn"
                      class:active={!timeFormat24h}
                      class:is-selected={!timeFormat24h}
                      role="radio"
                      aria-checked={!timeFormat24h}
                      onclick={() => setTimeFormat(false)}
                    >12h</button>
                    <button
                      class="theme-seg-btn"
                      class:active={timeFormat24h}
                      class:is-selected={timeFormat24h}
                      role="radio"
                      aria-checked={timeFormat24h}
                      onclick={() => setTimeFormat(true)}
                    >24h</button>
                  </div>
                </div>
                {#if !phone}<p class="setting-hint">For every time shown in the app.</p>{/if}
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Accessibility</div>
                <div class="setting-row">
                  <div class="setting-label">High contrast</div>
                  <button class="toggle-btn" class:on={highContrast} onclick={toggleHighContrast} aria-label="Toggle high contrast" role="switch" aria-checked={highContrast}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint">Stronger text and borders, in Light or Dark.</p>

                <div class="setting-row">
                  <div class="setting-label">Reduce motion</div>
                  <button class="toggle-btn" class:on={reduceMotion} onclick={toggleReduceMotion} aria-label="Toggle reduce motion" role="switch" aria-checked={reduceMotion}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if !phone}<p class="setting-hint">Turns off slide and fade animations.</p>{/if}

                <div class="setting-row">
                  <div class="setting-label">Reduce transparency</div>
                  <button class="toggle-btn" class:on={reduceTransparency} onclick={toggleReduceTransparency} aria-label="Toggle reduce transparency" role="switch" aria-checked={reduceTransparency}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if !phone}<p class="setting-hint">Makes see-through bars and panels solid.</p>{/if}

                {#if isNativePlatform()}
                  <div class="setting-row">
                    <div class="setting-label">Haptic feedback</div>
                    <button class="toggle-btn" class:on={hapticsEnabled} onclick={toggleHaptics} aria-label="Toggle haptic feedback" role="switch" aria-checked={hapticsEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  {#if !phone}<p class="setting-hint">Short clicks when you finish a task, hold or drag, or turn a time wheel.</p>{/if}
                {/if}
              </div>

