import { beforeEach, describe, expect, it, vi } from 'vitest';

// The phone's answer, swapped per test; the plugin is created once at import.
const native = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@capacitor/core', async (orig) => ({ ...(await orig<object>()), registerPlugin: () => native }));

beforeEach(() => { localStorage.clear(); vi.resetModules(); native.get.mockReset(); });

async function fresh() {
  const config = await import('../src/config');
  const { readDeviceRegion } = await import('../src/lib/deviceRegion');
  return { config, readDeviceRegion };
}

describe("the phone's own first day and clock", () => {
  it('stand in for the language on a new install', async () => {
    native.get.mockResolvedValue({ monday: true, h24: false });
    const { config, readDeviceRegion } = await fresh();
    await readDeviceRegion();
    expect(config.getWeekStartsMonday()).toBe(true);
    expect(config.getTimeFormat24h()).toBe(false);
    native.get.mockResolvedValue({ monday: false, h24: true });
    await readDeviceRegion();
    expect(config.getWeekStartsMonday()).toBe(false);
    expect(config.getTimeFormat24h()).toBe(true);
  });

  it('never override a choice made in Settings', async () => {
    native.get.mockResolvedValue({ monday: false, h24: false });
    const { config, readDeviceRegion } = await fresh();
    config.setWeekStartsMonday(true);
    config.setTimeFormat24h(true);
    await readDeviceRegion();
    expect(config.getWeekStartsMonday()).toBe(true);
    expect(config.getTimeFormat24h()).toBe(true);
  });

  it('leave the language default when the phone fails or is slow to answer', async () => {
    const { config, readDeviceRegion } = await fresh();
    native.get.mockRejectedValue(new Error('no plugin'));
    await readDeviceRegion();
    expect(config.getWeekStartsMonday()).toBe(config.localeWeekStartsMonday());
    vi.useFakeTimers();
    native.get.mockReturnValue(new Promise(() => {}));
    const done = vi.fn();
    readDeviceRegion(300).then(done);
    await vi.advanceTimersByTimeAsync(300);
    expect(done).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
