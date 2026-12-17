import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// The vibration vocabulary: one gate, ticks spaced out, a failure felt only
// right after a touch, and every kind known to the Android side.
const perform = vi.fn(async (_o: { kind: string }) => {});
const cfg = vi.hoisted(() => ({ native: true, on: true }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({ perform: (o: { kind: string }) => perform(o) }) }));
vi.mock('../src/config', () => ({ isNativePlatform: () => cfg.native, isHapticsEnabled: () => cfg.on }));

import { haptic, hapticFailed, type HapticKind } from '../src/lib/haptics';

let now = 1000;
beforeEach(() => { perform.mockClear(); cfg.native = true; cfg.on = true; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => vi.restoreAllMocks());

describe('haptics', () => {
  it('clicks only on the phone and only with the switch on', () => {
    haptic('confirm');
    expect(perform).toHaveBeenLastCalledWith({ kind: 'confirm' });
    cfg.on = false; haptic('confirm');
    cfg.on = true; cfg.native = false; haptic('confirm');
    expect(perform).toHaveBeenCalledTimes(1);
  });

  it('a fast wheel gives one tick per 35 ms; other kinds are never held back', () => {
    now = 5000; haptic('dial');
    now = 5010; haptic('dial');
    now = 5020; haptic('confirm');
    now = 5040; haptic('dial');
    expect(perform.mock.calls.map(c => c[0].kind)).toEqual(['dial', 'confirm', 'dial']);
  });

  it('a failed save is felt only right after a touch', () => {
    now = 20000; hapticFailed();
    expect(perform).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointerdown'));
    now = 21000; hapticFailed();
    expect(perform).toHaveBeenLastCalledWith({ kind: 'reject' });
    now = 30000; hapticFailed();
    expect(perform).toHaveBeenCalledTimes(1);
  });

  it('every kind has a click on the Android side', () => {
    const java = readFileSync('android/app/src/main/java/com/offlog/app/HapticsPlugin.java', 'utf8');
    const ts = readFileSync('src/lib/haptics.ts', 'utf8');
    const kinds = [...ts.match(/export type HapticKind = ([^;]+);/)![1].matchAll(/'(\w+)'/g)].map(m => m[1]) as HapticKind[];
    expect(kinds.length).toBeGreaterThan(5);
    for (const k of kinds) expect(java).toContain(`case "${k}":`);
    expect(readFileSync('android/app/src/main/java/com/offlog/app/MainActivity.java', 'utf8')).toContain('registerPlugin(HapticsPlugin.class)');
  });
});
