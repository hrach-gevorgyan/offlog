import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

// Where sync credentials live on each platform (the OS credential store,
// never localStorage, on Windows and Android), the one-time move out of the
// old plaintext keys, and the desktop-only host warnings.
const bio = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('@capgo/capacitor-native-biometric', () => ({ NativeBiometric: { getCredentials: (o: unknown) => bio.get(o), setCredentials: (o: unknown) => bio.set(o) } }));
const priv = vi.hoisted(() => ({ enable: vi.fn(), disable: vi.fn() }));
vi.mock('@capacitor/privacy-screen', () => ({ PrivacyScreen: { enable: () => priv.enable(), disable: () => priv.disable() } }));
const ev = vi.hoisted(() => ({ cb: null as null | ((e: { payload: string }) => void) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: async (_n: string, cb: (e: { payload: string }) => void) => { ev.cb = cb; return () => {}; } }));

import * as cfg from '../src/config';

const invoke = vi.fn();
const asTauri = () => { (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke }; };
const asAndroid = () => { (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true }; };

beforeEach(() => {
  localStorage.clear();
  invoke.mockReset();
  bio.get.mockReset(); bio.set.mockReset().mockResolvedValue(undefined);
  priv.enable.mockReset(); priv.disable.mockReset();
  ev.cb = null;
});
afterEach(() => {
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  delete (window as { Capacitor?: unknown }).Capacitor;
});

describe('sync credentials on Windows', () => {
  it('are kept by the desktop app, never in localStorage', async () => {
    asTauri();
    invoke.mockResolvedValue(undefined);
    await cfg.setSyncCredentials('offlog', 'pw');
    expect(invoke).toHaveBeenCalledWith('store_sync_secret', { user: 'offlog', pass: 'pw' });
    expect(localStorage.getItem('offlog_sync_user')).toBeNull();
    expect(localStorage.getItem('offlog_sync_pass')).toBeNull();
    invoke.mockResolvedValue({ user: 'offlog', pass: 'pw' });
    expect(await cfg.getSyncCredentials()).toEqual({ user: 'offlog', pass: 'pw' });
    expect(invoke).toHaveBeenLastCalledWith('get_sync_secret', undefined);
  });

  it('nothing stored, or the command failing, reads as not configured', async () => {
    asTauri();
    invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('x'));
    const empty = await cfg.getSyncCredentials();
    expect(await cfg.getSyncCredentials()).toEqual(empty);
    expect(empty.user).not.toBe('offlog');
  });

  it('old plaintext credentials move into the desktop store and are deleted', async () => {
    asTauri();
    localStorage.setItem('offlog_sync_user', 'old-user');
    localStorage.setItem('offlog_sync_pass', 'old-pass');
    invoke.mockImplementation(async (cmd: string) => (cmd === 'get_sync_secret' ? { user: 'old-user', pass: 'old-pass' } : undefined));
    expect(await cfg.getSyncCredentials()).toEqual({ user: 'old-user', pass: 'old-pass' });
    expect(invoke).toHaveBeenCalledWith('store_sync_secret', { user: 'old-user', pass: 'old-pass' });
    expect(localStorage.getItem('offlog_sync_user')).toBeNull();
    expect(localStorage.getItem('offlog_sync_pass')).toBeNull();
  });

  it('a failed move keeps the old credentials, so nothing is lost', async () => {
    asTauri();
    localStorage.setItem('offlog_sync_pass', 'old-pass');
    invoke.mockRejectedValue(new Error('vault locked'));
    await expect(cfg.getSyncCredentials()).rejects.toThrow('vault locked');
    expect(localStorage.getItem('offlog_sync_pass')).toBe('old-pass');
  });
});

describe('sync credentials on Android', () => {
  // A fake credential store: what setCredentials keeps, getCredentials returns.
  function store() {
    let kept: { username: string; password: string; server: string } | null = null;
    bio.set.mockImplementation(async (o: { username: string; password: string; server: string }) => { kept = o; });
    bio.get.mockImplementation(async (o: { server: string }) => { if (!kept || kept.server !== o.server) throw new Error('No credentials'); return kept; });
    return () => kept;
  }

  it('are kept in the credential store under the sync server name, never in localStorage', async () => {
    asAndroid();
    const kept = store();
    await cfg.setSyncCredentials('u', 'p');
    expect(kept()?.server).toBe('offlog-sync');
    expect(await cfg.getSyncCredentials()).toEqual({ user: 'u', pass: 'p' });
    expect(localStorage.getItem('offlog_sync_user')).toBeNull();
    expect(localStorage.getItem('offlog_sync_pass')).toBeNull();
  });

  it('nothing stored reads as not configured', async () => {
    asAndroid();
    store();
    expect((await cfg.getSyncCredentials()).user).not.toBe('u');
  });

  it('a lone legacy username moves into the store, with an empty password, and is deleted', async () => {
    asAndroid();
    store();
    localStorage.setItem('offlog_sync_user', 'only-user');
    expect(await cfg.getSyncCredentials()).toEqual({ user: 'only-user', pass: '' });
    expect(localStorage.getItem('offlog_sync_user')).toBeNull();
  });
});

describe('desktop host warnings', () => {
  it('other hosts found on the network are surfaced; none found leaves the warning off', async () => {
    asTauri();
    cfg.otherHostsDetected.set([]);
    invoke.mockResolvedValueOnce([]);
    await cfg.checkForOtherHosts();
    expect(get(cfg.otherHostsDetected)).toEqual([]);
    invoke.mockResolvedValueOnce([{ uuid: 'u2', name: 'Laptop' }]);
    await cfg.checkForOtherHosts();
    expect(get(cfg.otherHostsDetected)).toEqual([{ uuid: 'u2', name: 'Laptop' }]);
    expect(invoke).toHaveBeenCalledWith('get_detected_other_hosts', undefined);
    invoke.mockRejectedValueOnce(new Error('older build'));
    await expect(cfg.checkForOtherHosts()).resolves.toBeUndefined();
  });

  it('sync data set aside is read at start and followed by its event', async () => {
    asTauri();
    cfg.syncDataSetAside.set(null);
    invoke.mockResolvedValueOnce('C:/old-sync');
    await cfg.watchSyncDataSetAside();
    expect(get(cfg.syncDataSetAside)).toBe('C:/old-sync');
    ev.cb!({ payload: 'C:/newer' });
    expect(get(cfg.syncDataSetAside)).toBe('C:/newer');
  });

  it('off the desktop, neither check runs', async () => {
    await cfg.checkForOtherHosts();
    await cfg.watchSyncDataSetAside();
    expect(invoke).not.toHaveBeenCalled();
    expect(ev.cb).toBeNull();
  });
});

describe('privacy screen follows the lock and its toggle', () => {
  it('is on only with both a PIN and the toggle; a plugin failure is ignored', async () => {
    asAndroid();
    cfg.setPrivacyScreenEnabled(true);
    await cfg.syncPrivacyScreen();
    expect(priv.disable).toHaveBeenCalledTimes(1);
    await cfg.setAppLockPin('1234');
    await cfg.syncPrivacyScreen();
    expect(priv.enable).toHaveBeenCalledTimes(1);
    priv.enable.mockRejectedValue(new Error('x'));
    await expect(cfg.syncPrivacyScreen()).resolves.toBeUndefined();
    priv.disable.mockClear();
    cfg.clearAppLockPin(); // all the recovery code does
    await vi.waitFor(() => expect(priv.disable).toHaveBeenCalledTimes(1));
  });
});

describe('stored preferences', () => {
  it('quiet hours: unreadable storage falls back to off; a partial value keeps the defaults', () => {
    localStorage.setItem('offlog_quiet_hours', '{broken');
    expect(cfg.getQuietHours()).toEqual({ enabled: false, start: '22:00', end: '07:00' });
    localStorage.setItem('offlog_quiet_hours', '{"enabled":true}');
    expect(cfg.getQuietHours()).toEqual({ enabled: true, start: '22:00', end: '07:00' });
  });

  it('an update relaunch is taken once', () => {
    cfg.markUpdateRelaunch(true);
    expect(cfg.takeUpdateRelaunch()).toBe(true);
    expect(cfg.takeUpdateRelaunch()).toBe(false);
    cfg.markUpdateRelaunch(true);
    cfg.markUpdateRelaunch(false);
    expect(cfg.takeUpdateRelaunch()).toBe(false);
  });

  it('a hand-set server forgets the paired computer and its sync key', () => {
    cfg.setPairedHostUuid('u1');
    cfg.setPairedHostName('PC');
    cfg.setSyncKey(btoa('k'.repeat(32)));
    cfg.clearPairedHost();
    expect(cfg.getPairedHostUuid()).toBeNull();
    expect(cfg.getPairedHostName()).toBeNull();
    expect(cfg.getSyncKey()).toBe('');
  });
});
