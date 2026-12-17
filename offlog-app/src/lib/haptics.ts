// Every vibration goes through here, so the isNativePlatform()/
// isHapticsEnabled() gate lives in one place. Android only: the PC never
// vibrates. Each kind is one of Android's own touch clicks (HapticsPlugin.java),
// chosen by what the finger just did:
//   confirm  a task finished, Quick Add saved
//   off      a task or step undone, a pin or Focus pick taken away
//   on       a step ticked, pinned, picked for Focus
//   hold     a hold that opens a menu or starts Select mode
//   pickup   something lifted to drag
//   slot     a dragged item passing another place
//   drop     a dragged item put down somewhere new
//   dial     a time wheel passing a number
//   edge     a swipe crossing the point where letting go acts; unedge going back
//   reject   a change the person just made could not be saved
// Only in answer to the person's own touch: never for sync, reminders,
// typing, or plain taps on buttons and tabs.
import { registerPlugin } from '@capacitor/core';
import { isNativePlatform, isHapticsEnabled } from '../config';

export type HapticKind = 'confirm' | 'reject' | 'on' | 'off' | 'hold' | 'pickup' | 'drop' | 'slot' | 'dial' | 'edge' | 'unedge';

const Haptics = registerPlugin<{ perform(o: { kind: HapticKind }): Promise<void> }>('OfflogHaptics');

// A fast flick of a wheel passes many numbers a frame: the motor gets one
// tick per 35 ms, which still feels like every notch.
const TICKS: Partial<Record<HapticKind, true>> = { slot: true, dial: true };
const TICK_GAP_MS = 35;
let lastTick = 0;

export function haptic(kind: HapticKind): void {
  if (!isNativePlatform() || !isHapticsEnabled()) return;
  if (TICKS[kind]) {
    const now = performance.now();
    if (now - lastTick < TICK_GAP_MS) return;
    lastTick = now;
  }
  // Best effort: a missed click is never worth an error.
  Haptics.perform({ kind }).catch(() => {});
}

// "Could not save" follows a touch only when one just happened; an error
// from sync or a background write stays silent.
let lastTouch = -Infinity;
const TOUCH_WINDOW_MS = 1500;
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => { lastTouch = performance.now(); }, { capture: true, passive: true });
export function hapticFailed(): void {
  if (performance.now() - lastTouch <= TOUCH_WINDOW_MS) haptic('reject');
}
