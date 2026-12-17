import { isAppLockEnabled, setAppLockPin, clearAppLockPin, getAppLockTimeoutMinutes, setAppLockTimeoutMinutes, getAppLockHint, isAppLockBiometricEnabled, setAppLockBiometricEnabled, syncPrivacyScreen, isPrivacyScreenEnabled, setPrivacyScreenEnabled, APP_LOCK_CHANGED } from '../../../config';
import { newPinError } from '../settingsHelpers';

// The App lock settings on both shells. Each control writes at once, not
// buffered behind the PC's footer button — PIN entry has its own inline
// validation/error state that doesn't fit the generic "collect every field,
// write them all on Save" flow. Methods are arrow fields: the pages receive
// them as plain callbacks.
export class AppLockSettings {
  enabled = $state.raw(isAppLockEnabled());
  private timeout = getAppLockTimeoutMinutes();
  lockTimeoutStr = $state.raw(String(this.timeout));
  showPinForm = $state(false);
  newPin = $state('');
  confirmPin = $state('');
  pinHint = $state('');
  pinError = $state('');
  pinSaving = $state(false);
  // Shown once, right after setAppLockPin() makes one: the plaintext code is
  // never stored. The shell clears it once the person says it is saved.
  recoveryCode = $state<string | null>(null);
  private onRecoveryCode?: () => void;

  /** onRecoveryCode: a new code is about to show (the phone arms its Back guard). */
  constructor(opts: { onRecoveryCode?: () => void } = {}) {
    this.onRecoveryCode = opts.onRecoveryCode;
  }

  /** The lock screen's "Forgot PIN?" clears the PIN, and the switches with it, while this page may be open. */
  refresh = () => {
    this.enabled = isAppLockEnabled();
    this.biometricEnabled = isAppLockBiometricEnabled();
    this.privacyScreenEnabled = isPrivacyScreenEnabled();
  };
  /** For onMount: follows APP_LOCK_CHANGED until the returned cleanup runs. */
  listen = () => {
    window.addEventListener(APP_LOCK_CHANGED, this.refresh);
    return () => window.removeEventListener(APP_LOCK_CHANGED, this.refresh);
  };

  // Its own control, deliberately not tied to isAppLockEnabled() (see
  // config.ts). OFF by default: Android's FLAG_SECURE (what this sets)
  // blocks ALL screenshots while the app is foregrounded, not just the
  // recents-switcher preview it's meant to hide — too big a side effect
  // to bundle into turning on a PIN.
  privacyScreenEnabled = $state.raw(isPrivacyScreenEnabled());
  togglePrivacyScreen = () => {
    this.privacyScreenEnabled = !this.privacyScreenEnabled;
    setPrivacyScreenEnabled(this.privacyScreenEnabled);
    syncPrivacyScreen();
  };

  biometricEnabled = $state.raw(isAppLockBiometricEnabled());
  biometricError = $state('');
  biometricBusy = $state(false);
  // Distinguishes "nothing enrolled" from any other failure so the
  // "Open Settings" deep-link only shows when it'd
  // actually help — a wrong-fingerprint or cancelled prompt isn't fixed
  // by visiting enrollment settings.
  biometricNoneEnrolled = $state(false);

  // Enabling requires a live device check + a real successful prompt —
  // not just flipping a flag — so a device with no fingerprint/face
  // enrolled never silently ends up "enabled" with no way to actually
  // unlock. Biometric sits alongside the PIN: opt-in, Android only.
  // Disabling never needs the device, it just
  // turns the faster path back off; the PIN keeps working either way.
  toggleBiometric = async () => {
    this.biometricError = '';
    this.biometricNoneEnrolled = false;
    if (this.biometricEnabled) {
      setAppLockBiometricEnabled(false);
      this.biometricEnabled = false;
      return;
    }
    this.biometricBusy = true;
    try {
      const { NativeBiometric } = await import('@capgo/capacitor-native-biometric');
      const available = await NativeBiometric.isAvailable();
      if (!available.isAvailable) {
        this.biometricError = 'No fingerprint or face is enrolled on this device yet — add one in your phone\'s system settings first.';
        this.biometricNoneEnrolled = true;
        return;
      }
      await NativeBiometric.verifyIdentity({ maxAttempts: 5, reason: 'Enable biometric unlock for Offlog', title: 'Confirm it\'s you' });
      setAppLockBiometricEnabled(true);
      this.biometricEnabled = true;
    } catch {
      this.biometricError = 'Could not confirm your fingerprint/face. Please try again.';
    } finally {
      this.biometricBusy = false;
    }
  };

  // Android's Settings.ACTION_BIOMETRIC_ENROLL needs API 30+; a device
  // between this app's minSdk (24) and 30 doesn't have that action at
  // all, so falls back to the generic (API-1-old) Security settings
  // screen instead of silently doing nothing. @capacitor/app-launcher's
  // openUrl() falls through to `new Intent(url)` when the string isn't a
  // URL or package name, which Android's Intent(String action)
  // constructor treats as a genuine intent action — undocumented plugin
  // behavior, verified in its Android source (AppLauncherPlugin.java).
  openBiometricEnrollment = async () => {
    try {
      const { AppLauncher } = await import('@capacitor/app-launcher');
      const result = await AppLauncher.openUrl({ url: 'android.settings.BIOMETRIC_ENROLL' });
      if (!result.completed) await AppLauncher.openUrl({ url: 'android.settings.SECURITY_SETTINGS' });
    } catch {
      // Best-effort — the inline error message already explains what to do manually.
    }
  };

  openPinForm = () => {
    this.newPin = ''; this.confirmPin = ''; this.pinError = '';
    this.pinHint = getAppLockHint() ?? ''; // pre-fill so changing the PIN doesn't silently drop an existing hint
    this.showPinForm = true;
  };

  savePin = async () => {
    const invalid = newPinError(this.newPin, this.confirmPin, this.pinHint);
    if (invalid) { this.pinError = invalid; return; }
    this.pinSaving = true;
    try {
      const result = await setAppLockPin(this.newPin, this.pinHint);
      this.enabled = true;
      this.showPinForm = false;
      syncPrivacyScreen();
      if (result.recoveryCode) { this.recoveryCode = result.recoveryCode; this.onRecoveryCode?.(); }
    } catch {
      this.pinError = 'Could not save PIN. Please try again.';
    } finally {
      this.pinSaving = false;
    }
  };

  // Change/Remove both pass through ConfirmPinGate first, proving
  // knowledge of the *current* PIN like any password change. Entering the
  // PIN IS the confirmation — don't add an "are you sure" on top. Initial
  // setup (no PIN exists yet) never gates.
  pinGateMode = $state.raw<'change' | 'remove' | null>(null);

  onPinGateVerified = () => {
    const mode = this.pinGateMode;
    this.pinGateMode = null;
    if (mode === 'change') this.openPinForm();
    else if (mode === 'remove') {
      clearAppLockPin();
      this.enabled = false;
      this.biometricEnabled = false;
      this.privacyScreenEnabled = false;
      syncPrivacyScreen();
    }
  };

  onLockTimeoutChange = (v: string) => {
    this.timeout = Number(v);
    setAppLockTimeoutMinutes(this.timeout);
  };
}
