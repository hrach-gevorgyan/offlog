// Where the app runs, and the one way into the Windows side.

// Android is the only Capacitor-native platform this project ships, so
// "native platform" and "Android" are the same thing here in practice.
export function isNativePlatform(): boolean {
  return !!window.Capacitor?.isNativePlatform?.();
}

// The presence of Tauri's IPC global is the platform check; invokeTauri()
// below is the single call site that reaches through it.
export function isTauri(): boolean {
  return !!window.__TAURI_INTERNALS__;
}

export function invokeTauri<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  // Every caller is expected to gate on isTauri(); rejecting off-Tauri
  // keeps a missed gate a handled promise rejection rather than a
  // TypeError thrown synchronously out of the call site.
  const ipc = window.__TAURI_INTERNALS__;
  if (!ipc) return Promise.reject(new Error('Not running under Tauri'));
  return ipc.invoke(cmd, args);
}
