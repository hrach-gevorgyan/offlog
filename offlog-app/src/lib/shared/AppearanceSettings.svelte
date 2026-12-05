<script lang="ts">
  import { isNativePlatform, setCalendarDots } from '../../config';
  import { calendarDots } from './calendarDots';
  import type { ThemeMode } from '../theme';

  export let themeMode: ThemeMode;
  export let selectThemeMode: (mode: ThemeMode) => void;
  export let weekStartsMonday: boolean;
  export let setWeekStart: (monday: boolean) => void;
  export let timeFormat24h: boolean;
  export let setTimeFormat: (is24h: boolean) => void;
  export let highContrast: boolean;
  export let toggleHighContrast: () => void;
  export let reduceMotion: boolean;
  export let toggleReduceMotion: () => void;
  export let reduceTransparency: boolean;
  export let toggleReduceTransparency: () => void;
  export let hapticsEnabled: boolean;
  export let toggleHaptics: () => void;
  // The phone page drops the hints its labels already make obvious.
  export let phone = false;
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
                        on:click={() => selectThemeMode(mode)}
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
                      on:click={() => setWeekStart(false)}
                    >Sunday</button>
                    <button
                      class="theme-seg-btn"
                      class:active={weekStartsMonday}
                      class:is-selected={weekStartsMonday}
                      role="radio"
                      aria-checked={weekStartsMonday}
                      on:click={() => setWeekStart(true)}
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
                      on:click={() => setCalendarDots('priority')}
                    >Priority</button>
                    <button
                      class="theme-seg-btn"
                      class:active={$calendarDots === 'space'}
                      class:is-selected={$calendarDots === 'space'}
                      role="radio"
                      aria-checked={$calendarDots === 'space'}
                      on:click={() => setCalendarDots('space')}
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
                      on:click={() => setTimeFormat(false)}
                    >12h</button>
                    <button
                      class="theme-seg-btn"
                      class:active={timeFormat24h}
                      class:is-selected={timeFormat24h}
                      role="radio"
                      aria-checked={timeFormat24h}
                      on:click={() => setTimeFormat(true)}
                    >24h</button>
                  </div>
                </div>
                {#if !phone}<p class="setting-hint">For every time shown in the app.</p>{/if}
              </div>

              <div class="setting-group">
                <div class="setting-section-title">Accessibility</div>
                <div class="setting-row">
                  <div class="setting-label">High contrast</div>
                  <button class="toggle-btn" class:on={highContrast} on:click={toggleHighContrast} aria-label="Toggle high contrast" role="switch" aria-checked={highContrast}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                <p class="setting-hint">Stronger text and borders, in Light or Dark.</p>

                <div class="setting-row">
                  <div class="setting-label">Reduce motion</div>
                  <button class="toggle-btn" class:on={reduceMotion} on:click={toggleReduceMotion} aria-label="Toggle reduce motion" role="switch" aria-checked={reduceMotion}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if !phone}<p class="setting-hint">Turns off slide and fade animations.</p>{/if}

                <div class="setting-row">
                  <div class="setting-label">Reduce transparency</div>
                  <button class="toggle-btn" class:on={reduceTransparency} on:click={toggleReduceTransparency} aria-label="Toggle reduce transparency" role="switch" aria-checked={reduceTransparency}>
                    <span class="toggle-knob"></span>
                  </button>
                </div>
                {#if !phone}<p class="setting-hint">Makes see-through bars and panels solid.</p>{/if}

                {#if isNativePlatform()}
                  <div class="setting-row">
                    <div class="setting-label">Haptic feedback</div>
                    <button class="toggle-btn" class:on={hapticsEnabled} on:click={toggleHaptics} aria-label="Toggle haptic feedback" role="switch" aria-checked={hapticsEnabled}>
                      <span class="toggle-knob"></span>
                    </button>
                  </div>
                  {#if !phone}<p class="setting-hint">A small vibration on checkbox toggles and drag-and-drop.</p>{/if}
                {/if}
              </div>

