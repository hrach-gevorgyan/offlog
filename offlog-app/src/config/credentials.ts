// The sync user and password.
import { envPass, envUser } from './env';
import { invokeTauri, isNativePlatform, isTauri } from './platform';

// The PC app's pairing handshake generates a random password per install, so
// a fixed user/password baked into the JS bundle could never match every PC a
// device might sync to. Credentials are per-device, stored like the URL.
//
// No credential may ever be hardcoded here as a fallback.
// VITE_SYNC_USER/VITE_SYNC_PASS come from `.env.local` only (git-ignored) for
// local dev; everyone else gets '' until they pair or type credentials in,
// the same "not configured yet" semantics DEFAULT_SYNC_URL uses above.
// Settings shows "Not connected" for an empty URL, and an empty password
// fails auth cleanly (401).
const DEFAULT_SYNC_USER = envUser ?? '';
const DEFAULT_SYNC_PASS = envPass ?? '';

// The sync password is a real secret (a paired device's actual credential),
// unlike the URL/port above -- stored encrypted at rest where a real
// platform primitive exists for it:
//   - Tauri (Windows): DPAPI-encrypted, via offlog-desktop's
//     store_sync_secret/get_sync_secret commands (secure_storage.rs) --
//     tied to the current Windows user account, transparent, no prompt.
//   - Android: Keystore-backed, via the already-installed
//     @capgo/capacitor-native-biometric plugin's setCredentials/getCredentials
//     (AES/GCM, unlockedDeviceRequired -- no biometric prompt needed at
//     sync time, just requires the device to have been unlocked since
//     boot).
//   - Plain web: no OS-level secure-storage primitive exists in a browser,
//     and this build is a dev/test surface rather than the primary way to
//     use the app -- kept as plain localStorage. An accepted limitation;
//     don't invent fake protection for it (an app-level "encryption" key
//     sitting in localStorage next to the ciphertext protects against
//     nothing).
const LEGACY_SYNC_USER_KEY = 'offlog_sync_user';
const LEGACY_SYNC_PASS_KEY = 'offlog_sync_pass';
const BIOMETRIC_SYNC_SERVER = 'offlog-sync';
// Until 7.5 username and password were encrypted under one key and one fixed
// IV, so the guessable username gave away as many characters of the password.
// An entry with no username, both values in the password, was written since.
const packSecret = (user: string, pass: string) => `${pass}\n${user}`;
function unpackSecret(secret: string): { user: string; pass: string } {
  const at = secret.lastIndexOf('\n');
  return at < 0 ? { user: '', pass: secret } : { user: secret.slice(at + 1), pass: secret.slice(0, at) };
}
// Set by every save, so re-storing an old entry can't overwrite a newer one.
let nativeSecretSaved = false;

async function migrateLegacyCredentialsIfNeeded(): Promise<void> {
  // Migrates credentials out of the old plaintext localStorage keys. Only
  // Tauri/Android have a *different* place to move them to -- on plain web
  // setSyncCredentials() writes right back to these same keys, so deleting
  // them unconditionally after "migrating" would erase the value there.
  if (!isTauri() && !isNativePlatform()) return;
  const user = localStorage.getItem(LEGACY_SYNC_USER_KEY);
  const pass = localStorage.getItem(LEGACY_SYNC_PASS_KEY);
  if (user === null && pass === null) return;
  await setSyncCredentials(user ?? '', pass ?? '');
  localStorage.removeItem(LEGACY_SYNC_USER_KEY);
  localStorage.removeItem(LEGACY_SYNC_PASS_KEY);
}

export async function getSyncCredentials(): Promise<{ user: string; pass: string }> {
  await migrateLegacyCredentialsIfNeeded();

  if (isTauri()) {
    try {
      const secret = await invokeTauri<{ user: string; pass: string } | null>('get_sync_secret');
      if (secret) return secret;
    } catch {
      // command unavailable (older build) or nothing stored yet -- fall
      // through to the "not configured" default below.
    }
    return { user: DEFAULT_SYNC_USER, pass: DEFAULT_SYNC_PASS };
  }

  if (isNativePlatform()) {
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      const creds = await NativeBiometric.getCredentials({ server: BIOMETRIC_SYNC_SERVER });
      if (!creds.username) return unpackSecret(creds.password);
      // Stored before packSecret: move it over; the old form still reads if that fails.
      if (!nativeSecretSaved) {
        nativeSecretSaved = true;
        await NativeBiometric.setCredentials({ username: '', password: packSecret(creds.username, creds.password), server: BIOMETRIC_SYNC_SERVER }).catch(() => {});
      }
      return { user: creds.username, pass: creds.password };
    } catch {
      // nothing stored yet (first run / never paired) -- same
      // "not configured" default the old localStorage miss used.
      return { user: DEFAULT_SYNC_USER, pass: DEFAULT_SYNC_PASS };
    }
  }

  return {
    user: localStorage.getItem(LEGACY_SYNC_USER_KEY) ?? DEFAULT_SYNC_USER,
    pass: localStorage.getItem(LEGACY_SYNC_PASS_KEY) ?? DEFAULT_SYNC_PASS,
  };
}

export async function setSyncCredentials(user: string, pass: string): Promise<void> {
  if (isTauri()) {
    await invokeTauri('store_sync_secret', { user, pass });
    return;
  }
  if (isNativePlatform()) {
    const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
    nativeSecretSaved = true;
    await NativeBiometric.setCredentials({ username: '', password: packSecret(user, pass), server: BIOMETRIC_SYNC_SERVER });
    return;
  }
  localStorage.setItem(LEGACY_SYNC_USER_KEY, user);
  localStorage.setItem(LEGACY_SYNC_PASS_KEY, pass);
}
