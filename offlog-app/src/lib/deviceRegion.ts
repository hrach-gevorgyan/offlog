// The device's own first day of the week and clock become the defaults in
// place of the WebView's language, which misses them: on Android the phone's
// Regional preferences and 24-hour switch (RegionPlugin.java), on Windows the
// Regional format (region.rs), which can differ from the display language.
// A choice made in Settings still wins.
import { registerPlugin } from '@capacitor/core';
import { setDeviceDateDefaults, isTauri, invokeTauri } from '../config';

type Region = { monday: boolean; h24: boolean };
const Phone = registerPlugin<{ get(): Promise<Region> }>('OfflogRegion');

function ask(): Promise<Region | null> {
  return isTauri() ? invokeTauri<Region | null>('get_region') : Phone.get();
}

// Asked before the first screen draws, so no date moves once shown; a device
// that doesn't answer in time leaves the language's defaults.
export function readDeviceRegion(waitMs = 300): Promise<void> {
  const answer = ask().then(r => { if (r) setDeviceDateDefaults(r); }).catch(() => {});
  return Promise.race([answer, new Promise<void>(r => setTimeout(r, waitMs))]);
}
