import { describe, expect, it } from 'vitest';
import { backupFileName } from '../src/lib/shared/settingsHelpers';
import { formatExtrasSummary } from '../src/lib/shared/taskHelpers';

describe('small shared wording', () => {
  // "House: roof" gave a backup name Windows refuses.
  it('a one-project backup name is one Windows accepts', () => {
    const name = backupFileName('p', [{ _id: 'p', name: 'House: roof Q1/Q2' }], new Date(2026, 11, 17));
    expect(name).not.toMatch(/[:/\\*?"<>|]/);
    expect(name.endsWith('-2026-12-17.json')).toBe(true);
  });
  // The empty task window summary lost its comma where the line breaks.
  it('a list in words keeps its comma at the line break', () => {
    const [first] = formatExtrasSummary('', null, 1, false, [], [], [], 0, [], '');
    expect(first.endsWith(',')).toBe(true);
  });
});
