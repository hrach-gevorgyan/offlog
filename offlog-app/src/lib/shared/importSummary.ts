import type { analyzeImport } from '../db';

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

// What a backup would restore, in words that add up to the button's number.
export function importSummary(p: ReturnType<typeof analyzeImport>): string {
  const { space, project, task } = p.byType;
  const rest = p.toCreate - space - project - task;
  const skip = p.toSkip ? ` ${n(p.toSkip, 'entry').replace('entrys', 'entries')} in it can't be read and will be skipped.` : '';
  return `${n(space, 'space')}, ${n(project, 'project')}, ${n(task, 'task')}${rest > 0 ? ` and ${n(rest, 'other')}, such as tags, fields and notes` : ''}.${skip} History is not part of a backup.`;
}
