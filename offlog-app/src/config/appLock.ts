// App lock and what it covers outside the app.
import { isNativePlatform } from './platform';

// App lock: a PIN gate on the UI, not data encryption. Per-device, like
// every other setting in config — the PIN never syncs, so a phone and a
// PC can have different PINs, or one locked and the other not. Stores a
// salted hash, not the plaintext PIN: not a real cryptographic secret
// either way, but a random salt + SHA-256 costs nothing.
const APP_LOCK_HASH_KEY = 'offlog_app_lock_hash';
const APP_LOCK_SALT_KEY = 'offlog_app_lock_salt';
const APP_LOCK_TIMEOUT_KEY = 'offlog_app_lock_timeout_minutes';
// A self-written reminder ("my old street address"), not a secret question
// with a verified answer — there's no server to check an answer against, so
// a real Q&A flow would just be a second PIN typed in plaintext for no extra
// security. Optional, shown on the lock screen so someone who forgot their
// PIN can jog their own memory before reaching for full recovery below.
const APP_LOCK_HINT_KEY = 'offlog_app_lock_hint';

// Recovery code: a random code shown to the user exactly ONCE, at the moment
// they first set a PIN — they save it themselves. "Forgot PIN" on the lock
// screen must require this code, never just a confirm dialog: a bypass
// reachable with zero knowledge isn't a lock at all. Requiring a secret that
// was only ever shown once is the closest thing to a real recovery route
// achievable with no accounts or server. Only the salted hash is stored, same
// as the PIN itself; the plaintext code is returned once from setAppLockPin()
// below and never persisted anywhere.
const APP_LOCK_RECOVERY_HASH_KEY = 'offlog_app_lock_recovery_hash';
const APP_LOCK_RECOVERY_SALT_KEY = 'offlog_app_lock_recovery_salt';

// Biometric unlock sits alongside the PIN and never replaces it — the PIN
// stays the only thing that can set/change/remove the lock or drive recovery.
// This is only a faster unlock path, opt-in per device via Settings (Android
// only). No new secret is stored: the OS holds the enrolled biometric, and
// this flag just remembers whether the user opted in on this device.
const APP_LOCK_BIOMETRIC_KEY = 'offlog_app_lock_biometric_enabled';

// Excludes visually-ambiguous characters (0/O, 1/I/L) since this gets
// hand-copied onto paper or typed back in under pressure.
function randomRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  // A secret, so a CSPRNG; bytes at or above 248 (8 x 31) are redrawn so
  // every character is equally likely.
  const pick = () => { const b = new Uint8Array(1); do crypto.getRandomValues(b); while (b[0] >= 248); return alphabet[b[0] % alphabet.length]; };
  const part = () => Array.from({ length: 5 }, pick).join('');
  return `${part()}-${part()}`;
}

// crypto.subtle needs a secure context — true for the dev server, the
// deployed HTTPS site, and Capacitor/Tauri's own WebView schemes, but
// falls back to a plain (much weaker, still not plaintext) hash rather
// than making the whole feature throw if some embedding context doesn't
// have it. Given the UI-gate-only threat model this protects, that
// fallback is an acceptable degradation, not a security hole.
async function hashWithSalt(salt: string, pin: string): Promise<string> {
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + pin));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0;
  const s = salt + pin;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return String(h >>> 0);
}

export function isAppLockEnabled(): boolean {
  return !!localStorage.getItem(APP_LOCK_HASH_KEY);
}

// Returns the plaintext recovery code ONLY the first time a PIN is set
// (transitioning disabled -> enabled) — a "Change PIN" on an
// already-enabled lock reuses the existing recovery code rather than
// silently invalidating whatever the user already saved. Returns null
// when no new code was generated (nothing new for the caller to show).
export async function setAppLockPin(pin: string, hint?: string): Promise<{ recoveryCode: string | null }> {
  const salt = crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
  const hash = await hashWithSalt(salt, pin);
  localStorage.setItem(APP_LOCK_SALT_KEY, salt);
  localStorage.setItem(APP_LOCK_HASH_KEY, hash);
  if (hint?.trim()) localStorage.setItem(APP_LOCK_HINT_KEY, hint.trim());
  else localStorage.removeItem(APP_LOCK_HINT_KEY);

  let recoveryCode: string | null = null;
  if (!localStorage.getItem(APP_LOCK_RECOVERY_HASH_KEY)) {
    recoveryCode = randomRecoveryCode();
    const rSalt = crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
    const rHash = await hashWithSalt(rSalt, recoveryCode);
    localStorage.setItem(APP_LOCK_RECOVERY_SALT_KEY, rSalt);
    localStorage.setItem(APP_LOCK_RECOVERY_HASH_KEY, rHash);
  }
  window.dispatchEvent(new Event(APP_LOCK_CHANGED));
  return { recoveryCode };
}

export function getAppLockHint(): string | null {
  return localStorage.getItem(APP_LOCK_HINT_KEY);
}

export function hasAppLockRecoveryCode(): boolean {
  return !!localStorage.getItem(APP_LOCK_RECOVERY_HASH_KEY);
}

// Sent on window whenever a PIN is set or cleared: the lock screen can do
// either while a Settings page showing the lock state is open.
export const APP_LOCK_CHANGED = 'offlog:app-lock-changed';

export function clearAppLockPin(): void {
  localStorage.removeItem(APP_LOCK_HASH_KEY);
  localStorage.removeItem(APP_LOCK_SALT_KEY);
  localStorage.removeItem(APP_LOCK_HINT_KEY);
  localStorage.removeItem(APP_LOCK_RECOVERY_HASH_KEY);
  localStorage.removeItem(APP_LOCK_RECOVERY_SALT_KEY);
  localStorage.removeItem(APP_LOCK_BIOMETRIC_KEY);
  localStorage.removeItem(PRIVACY_SCREEN_KEY);
  syncPrivacyScreen(); // or Android keeps blocking screenshots
  window.dispatchEvent(new Event(APP_LOCK_CHANGED));
}

export function isAppLockBiometricEnabled(): boolean {
  return localStorage.getItem(APP_LOCK_BIOMETRIC_KEY) === 'true';
}

export function setAppLockBiometricEnabled(enabled: boolean): void {
  if (enabled) localStorage.setItem(APP_LOCK_BIOMETRIC_KEY, 'true');
  else localStorage.removeItem(APP_LOCK_BIOMETRIC_KEY);
}

export async function verifyAppLockPin(pin: string): Promise<boolean> {
  const salt = localStorage.getItem(APP_LOCK_SALT_KEY);
  const storedHash = localStorage.getItem(APP_LOCK_HASH_KEY);
  if (!salt || !storedHash) return false;
  return (await hashWithSalt(salt, pin)) === storedHash;
}

export async function verifyAppLockRecoveryCode(code: string): Promise<boolean> {
  const salt = localStorage.getItem(APP_LOCK_RECOVERY_SALT_KEY);
  const storedHash = localStorage.getItem(APP_LOCK_RECOVERY_HASH_KEY);
  if (!salt || !storedHash) return false;
  // Shown as XXXXX-XXXXX; typed without the dash it is the same code.
  let typed = code.trim().toUpperCase().replace(/\s+/g, '');
  if (/^[A-Z0-9]{10}$/.test(typed)) typed = `${typed.slice(0, 5)}-${typed.slice(5)}`;
  return (await hashWithSalt(salt, typed)) === storedHash;
}

// Idle/background timeout before the lock screen reappears — launch
// (fresh page load / cold app start) always locks regardless of this,
// see App.svelte's onMount.
export function getAppLockTimeoutMinutes(): number {
  const stored = localStorage.getItem(APP_LOCK_TIMEOUT_KEY);
  return stored ? Number(stored) : 5;
}

export function setAppLockTimeoutMinutes(minutes: number): void {
  localStorage.setItem(APP_LOCK_TIMEOUT_KEY, String(minutes));
}

// A PIN on the lock screen still leaks a full screenshot preview of open
// tasks in Android's recent-apps switcher: the OS snapshots whatever was on
// screen the instant the app backgrounds, before AppLock.svelte can cover it.
// @capacitor/privacy-screen closes that gap by dimming that snapshot.
//
// Kept a separate, explicit, OFF-by-default toggle rather than auto-enabling
// with the PIN: Android's FLAG_SECURE (what PrivacyScreen.enable() sets)
// blocks ALL screenshots while the app is foregrounded, not just the
// recents-switcher snapshot, and there is no way to have one without the
// other. Only offered once a PIN exists.
const PRIVACY_SCREEN_KEY = 'offlog_privacy_screen_enabled';

export function isPrivacyScreenEnabled(): boolean {
  return localStorage.getItem(PRIVACY_SCREEN_KEY) === 'true';
}

export function setPrivacyScreenEnabled(enabled: boolean): void {
  if (enabled) localStorage.setItem(PRIVACY_SCREEN_KEY, 'true');
  else localStorage.removeItem(PRIVACY_SCREEN_KEY);
}

// Call after any change to the PIN (set, remove) or the toggle itself, as
// well as once at launch, so it never drifts out of sync.
export async function syncPrivacyScreen(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const { PrivacyScreen } = await import('@capacitor/privacy-screen');
    if (isAppLockEnabled() && isPrivacyScreenEnabled()) await PrivacyScreen.enable();
    else await PrivacyScreen.disable();
  } catch {
    // Best-effort — privacy screen is a hardening layer on top of the
    // PIN, not the PIN itself, so a plugin failure here shouldn't block
    // using the app.
  }
}
