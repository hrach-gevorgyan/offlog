// Android only: the phone's own first day of the week and clock
// (RegionPlugin.java) become the defaults in place of the WebView's language,
// which misses Android's Regional preferences and 24-hour switch. A choice
// made in Settings still wins.
import { registerPlugin } from '@capacitor/core';
import { setDeviceDateDefaults } from '../config';

const Region = registerPlugin<{ get(): Promise<{ monday: boolean; h24: boolean }> }>('OfflogRegion');

// Asked before the first screen draws, so no date moves once shown; a bridge
// that doesn't answer in time leaves the language's defaults.
export function readDeviceRegion(waitMs = 300): Promise<void> {
  const answer = Region.get().then(setDeviceDateDefaults).catch(() => {});
  return Promise.race([answer, new Promise<void>(r => setTimeout(r, waitMs))]);
}
