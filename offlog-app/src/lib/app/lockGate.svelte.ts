// App lock: locks on every fresh page load plus after `timeout` minutes of
// being backgrounded or idle while foregrounded. A UI gate, not encryption
// (see config.ts).
import { isAppLockEnabled, getAppLockTimeoutMinutes, syncPrivacyScreen } from '../../config';
import { refreshStatusBar } from '../theme';

export class LockGate {
  locked = $state(false);
  #idleTimer: ReturnType<typeof setTimeout> | null = null;
  #hiddenAt: number | null = null;
  #lastActivity = Date.now();

  resetIdleTimer = () => {
    if (this.#idleTimer) clearTimeout(this.#idleTimer);
    const now = Date.now();
    if (this.locked || !isAppLockEnabled()) { this.#lastActivity = now; return; }
    // Immediately (0) locks on leaving the app, not on a pause while it is in use.
    const minutes = getAppLockTimeoutMinutes();
    // Timers stall while the PC sleeps and a tray window gets no
    // visibilitychange, so the first input after waking checks the wall clock
    // before it re-arms the countdown.
    if (minutes > 0 && now - this.#lastActivity >= minutes * 60000) { this.locked = true; return; }
    this.#lastActivity = now;
    if (minutes > 0) this.#idleTimer = setTimeout(() => { this.locked = true; }, minutes * 60000);
  };

  #onVisibilityChange = () => {
    if (document.hidden) {
      this.#hiddenAt = Date.now();
      if (this.#idleTimer) clearTimeout(this.#idleTimer);
    } else {
      refreshStatusBar();
      if (this.#hiddenAt !== null && isAppLockEnabled() && (Date.now() - this.#hiddenAt) / 60000 >= getAppLockTimeoutMinutes()) {
        this.locked = true;
      }
      this.#hiddenAt = null;
      this.resetIdleTimer();
    }
  };

  onUnlocked = () => {
    this.locked = false;
    this.#lastActivity = Date.now();
    this.resetIdleTimer();
  };

  // The Windows window closed to the tray or minimized: the page itself is
  // never told. Closing always locks, as Settings says; minimizing only with
  // "Immediately".
  away = (closed: boolean) => { if (isAppLockEnabled() && (closed || getAppLockTimeoutMinutes() === 0)) this.locked = true; };

  /** For onMount; returns the cleanup. */
  install(): () => void {
    if (isAppLockEnabled()) this.locked = true;
    syncPrivacyScreen();
    const activityEvents = ['click', 'keydown', 'touchstart', 'mousemove'] as const;
    activityEvents.forEach(ev => window.addEventListener(ev, this.resetIdleTimer, { passive: true }));
    document.addEventListener('visibilitychange', this.#onVisibilityChange);
    this.resetIdleTimer();
    const settle = [400, 1500].map(ms => setTimeout(refreshStatusBar, ms));
    return () => {
      activityEvents.forEach(ev => window.removeEventListener(ev, this.resetIdleTimer));
      document.removeEventListener('visibilitychange', this.#onVisibilityChange);
      if (this.#idleTimer) clearTimeout(this.#idleTimer);
      settle.forEach(clearTimeout);
    };
  }
}
