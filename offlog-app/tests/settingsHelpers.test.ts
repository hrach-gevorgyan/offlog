import { describe, expect, it } from 'vitest';
import { newPinError, restoreSummary, backupFileName } from '../src/lib/shared/settingsHelpers';

// Logic both Settings screens (desktop SettingsPanel, phone PrefsPage) share,
// so a fix lands on both at once.
describe('newPinError', () => {
  it('names the first problem, in order', () => {
    expect(newPinError('12a4', '12a4', '')).toBe('A PIN is digits only.');
    expect(newPinError('123', '123', '')).toBe('PIN must be at least 4 digits.');
    expect(newPinError('1234', '1235', '')).toBe("PINs don't match.");
    expect(newPinError('1234', '1234', 'my 1234')).toBe("The hint can't contain the PIN itself.");
  });
  it('accepts a valid PIN, with or without a hint', () => {
    expect(newPinError('1234', '1234', '')).toBeNull();
    expect(newPinError('12345678', '12345678', 'birds')).toBeNull();
  });
});

describe('restoreSummary', () => {
  it('counts items and mentions skipped ones only when there are some', () => {
    expect(restoreSummary(1, 0)).toBe('Restored 1 item');
    expect(restoreSummary(12, 0)).toBe('Restored 12 items');
    expect(restoreSummary(12, 3)).toBe('Restored 12 items, 3 skipped');
  });
});

describe('backupFileName', () => {
  const projects = [{ _id: 'project:a', name: 'Home Renovation' }];
  const day = new Date(2026, 10, 30, 12);
  it('names a full backup and a one-project backup', () => {
    expect(backupFileName('', projects, day)).toBe('offlog-backup-2026-11-30.json');
    expect(backupFileName('project:a', projects, day)).toBe('offlog-home-renovation-2026-11-30.json');
    expect(backupFileName('project:gone', projects, day)).toBe('offlog-project-2026-11-30.json');
  });
});
