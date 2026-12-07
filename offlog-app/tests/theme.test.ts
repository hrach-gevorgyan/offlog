import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// The Android status bar's icons are drawn by the OS, not by the WebView,
// so only this plugin controls them. The strip's colour is CSS
// (--statusbar-fill) and the icon style is native -- they have to agree or
// the icons become invisible against their own background. Nothing else
// covers that pairing, and it can't be seen in jsdom, so assert the call.
const setStyle = vi.fn(() => Promise.resolve());
vi.mock('@capacitor/status-bar', () => ({
  StatusBar: { setStyle, setOverlaysWebView: vi.fn(() => Promise.resolve()) },
  Style: { Dark: 'DARK', Light: 'LIGHT' },
}));

const setBars = vi.fn(() => Promise.resolve());
vi.mock('@capacitor/core', () => ({
  SystemBars: { setStyle: setBars },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
  SystemBarType: { StatusBar: 'StatusBar' },
}));

const setTheme = vi.fn((_t: string | null) => Promise.resolve());
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme }) }));

const nativeOn = () => {
  (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
};
const nativeOff = () => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
};

// applyTheme() reads the mode from localStorage via getThemeMode().
const setMode = (m: string) => localStorage.setItem('theme_mode', m);

describe('theme — native status bar', () => {
  beforeEach(() => {
    setStyle.mockClear();
    localStorage.clear();
    document.body.className = '';
  });
  afterEach(nativeOff);

  it('asks for light icons in dark mode and dark icons in light mode', async () => {
    const { applyTheme } = await import('../src/lib/theme');
    nativeOn();

    setMode('dark');
    applyTheme();
    await vi.waitFor(() => expect(setStyle).toHaveBeenCalledWith({ style: 'DARK' }));

    setStyle.mockClear();
    setMode('light');
    applyTheme();
    await vi.waitFor(() => expect(setStyle).toHaveBeenCalledWith({ style: 'LIGHT' }));
  });

  // Both plugins re-apply their own last style on every rotation.
  it('tells Capacitor SystemBars the same', async () => {
    const { applyTheme } = await import('../src/lib/theme');
    nativeOn();
    for (const [mode, style] of [['dark', 'DARK'], ['light', 'LIGHT']]) {
      setBars.mockClear();
      setMode(mode);
      applyTheme();
      await vi.waitFor(() => expect(setBars).toHaveBeenCalledWith({ style, bar: 'StatusBar' }));
    }
  });

  it('over the phone hero: hero-coloured strip with light icons, back to the theme after', async () => {
    const { setStatusBarOnHero } = await import('../src/lib/theme');
    nativeOn();
    setMode('light');
    setStatusBarOnHero(true);
    // The strip follows only once the native icons have switched.
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
    await vi.waitFor(() => expect(setStyle).toHaveBeenCalledWith({ style: 'DARK' }));
    await vi.waitFor(() => expect(document.body.classList.contains('statusbar-hero')).toBe(true));
    setStyle.mockClear();
    setStatusBarOnHero(false);
    await vi.waitFor(() => expect(setStyle).toHaveBeenCalledWith({ style: 'LIGHT' }));
    await vi.waitFor(() => expect(document.body.classList.contains('statusbar-hero')).toBe(false));
  });

  it('no hero tint where the strip has no height (older WebViews), so the clock stays dark on light', async () => {
    const { setStatusBarOnHero } = await import('../src/lib/theme');
    nativeOn();
    setMode('light');
    setStatusBarOnHero(false);
    const strip = document.createElement('div');
    strip.className = 'status-bar-fill'; // jsdom: offsetHeight 0, like an inset-less WebView
    document.body.appendChild(strip);
    setStyle.mockClear();
    setStatusBarOnHero(true);
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
    await new Promise(r => setTimeout(r, 10));
    expect(setStyle).not.toHaveBeenCalledWith({ style: 'DARK' });
    strip.remove();
  });

  it('a glow claim tints the strip with dark icons; a plain screen on top clears it', async () => {
    const { claimStatusBar, setStatusBarOnHero } = await import('../src/lib/theme');
    nativeOff();
    setStatusBarOnHero(false);
    const glow = claimStatusBar({ lightIcons: false, glow: true });
    expect(document.body.classList.contains('statusbar-glow')).toBe(true);
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
    const plain = claimStatusBar(null);
    expect(document.body.classList.contains('statusbar-glow')).toBe(false);
    plain.release();
    expect(document.body.classList.contains('statusbar-glow')).toBe(true);
    glow.release();
    expect(document.body.classList.contains('statusbar-glow')).toBe(false);
  });

  it('a plain claim covers the hero tint, and releasing it hands the strip back', async () => {
    const { setStatusBarOnHero, claimStatusBar } = await import('../src/lib/theme');
    nativeOff();
    setStatusBarOnHero(true);
    expect(document.body.classList.contains('statusbar-hero')).toBe(true);
    const c = claimStatusBar(null);
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
    // The hero leaving after the screen claimed must not change the strip.
    setStatusBarOnHero(false);
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
    setStatusBarOnHero(true);
    c.release();
    expect(document.body.classList.contains('statusbar-hero')).toBe(true);
    setStatusBarOnHero(false);
    expect(document.body.classList.contains('statusbar-hero')).toBe(false);
  });

  it('does not touch the native status bar off Android', async () => {
    const { applyTheme } = await import('../src/lib/theme');
    nativeOff();

    setMode('dark');
    applyTheme();
    await new Promise(r => setTimeout(r, 10));
    expect(setStyle).not.toHaveBeenCalled();
  });

  it('the in-app Reduce motion switch puts body.reduce-motion on, which zeroes the CSS durations', async () => {
    const { setReduceMotion } = await import('../src/lib/theme');
    setReduceMotion(true);
    expect(document.body.classList.contains('reduce-motion')).toBe(true);
    setReduceMotion(false);
    expect(document.body.classList.contains('reduce-motion')).toBe(false);
  });

  it('the in-app Reduce transparency switch puts body.reduce-transparency on, which makes glass solid', async () => {
    const { setReduceTransparency, getReduceTransparency } = await import('../src/lib/theme');
    setReduceTransparency(true);
    expect(getReduceTransparency()).toBe(true);
    expect(document.body.classList.contains('reduce-transparency')).toBe(true);
    setReduceTransparency(false);
    expect(document.body.classList.contains('reduce-transparency')).toBe(false);
  });

  it('keeps the browser theme-color in step with the strip', async () => {
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    meta.setAttribute('content', '#000000');
    document.head.appendChild(meta);

    const { applyTheme } = await import('../src/lib/theme');

    setMode('dark');
    applyTheme();
    expect(meta.getAttribute('content')).toBe('#181a20');

    setMode('light');
    applyTheme();
    expect(meta.getAttribute('content')).toBe('#f6f7f9');

    meta.remove();
  });
});

// setTheme also forces the WebView's prefers-color-scheme, so System must
// release it (null) or later Windows theme changes never reach the app.
describe('theme — Windows window theme', () => {
  const tauriOn = () => { (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}; };
  const tauriOff = () => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; };
  beforeEach(() => { setTheme.mockClear(); localStorage.clear(); tauriOn(); });
  afterEach(tauriOff);

  it('forces Light and Dark but follows Windows in System', async () => {
    const { applyTheme } = await import('../src/lib/theme');
    setMode('dark'); applyTheme();
    await vi.waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('dark'));
    setMode('light'); applyTheme();
    await vi.waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('light'));
    setMode('system'); applyTheme();
    await vi.waitFor(() => expect(setTheme).toHaveBeenLastCalledWith(null));
  });
});
