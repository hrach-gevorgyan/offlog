import { describe, expect, it } from 'vitest';
import { importSummary } from '../src/lib/shared/importSummary';
const p = (space: number, project: number, task: number, meta = 0, toSkip = 0) =>
  ({ toCreate: space + project + task + meta, toSkip, byType: { space, project, task, meta, tag_color: 0 } });

describe('importSummary', () => {
  it('its parts add up to what the button says', () => {
    expect(importSummary(p(0, 1, 3, 4))).toBe('0 spaces, 1 project, 3 tasks and 4 others, such as tags, fields and notes. History is not part of a backup.');
    expect(importSummary(p(1, 2, 1))).toBe('1 space, 2 projects, 1 task. History is not part of a backup.');
    expect(importSummary(p(1, 1, 1, 1, 2))).toContain("and 1 other, such as tags, fields and notes. 2 entries in it can't be read");
  });
});
