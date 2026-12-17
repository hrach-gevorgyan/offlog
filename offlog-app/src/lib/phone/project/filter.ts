// A project screen's filter: the same five inputs the desktop FilterBar
// feeds into utils.filterTasks, so both apps agree on what a filter means.
import { filterTasks, type CustomFieldFilter } from '../../utils';
import type { TaskDoc, SavedFilterDoc } from '../../types';
import { getSavedFilters, putSavedFilter, removeSavedFilter } from '../../shared/savedFilters';

export interface Filter { search: string; col: string; prio: number; tag: string; fields: CustomFieldFilter[] }
export const EMPTY: Filter = { search: '', col: '', prio: 0, tag: '', fields: [] };

// How List orders its rows. The last two run newest first.
export const SORTS = ['Status', 'Due', 'Priority', 'Title', 'Newest', 'Last changed'] as const;
export type Sort = typeof SORTS[number];

export function applyFilter(tasks: TaskDoc[], f: Filter, columns?: { id: string }[]): TaskDoc[] {
  return filterTasks(tasks, f.search, f.col, f.prio, f.tag, f.fields, columns);
}

// What the Filter button counts as "on". Search has its own field in List.
export function activeCount(f: Filter): number {
  return (f.col ? 1 : 0) + (f.prio ? 1 : 0) + (f.tag ? 1 : 0) + f.fields.filter(x => x.fieldId && x.value).length;
}

// Saved filters are shared with the desktop (shared/savedFilters.ts), in the
// desktop's field names; these convert them to and from this screen's Filter.
export interface SavedFilter { name: string; filter: Filter }
const toFilter = (s: SavedFilterDoc): SavedFilter => ({
  name: s.name,
  filter: { search: s.search ?? '', col: s.filterCol ?? '', prio: s.filterPrio ?? 0, tag: s.filterTag ?? '', fields: s.customFieldFilters ?? [] },
});

export async function loadSaved(projectId: string): Promise<SavedFilter[]> {
  return (await getSavedFilters(projectId)).map(toFilter);
}

// Same name replaces, as on the desktop. Throws on a failed write.
export async function saveFilter(projectId: string, name: string, f: Filter): Promise<SavedFilter[]> {
  return (await putSavedFilter(projectId, { name, search: f.search, filterCol: f.col, filterPrio: f.prio, filterTag: f.tag, customFieldFilters: f.fields })).map(toFilter);
}

export async function deleteSaved(projectId: string, name: string): Promise<SavedFilter[]> {
  return (await removeSavedFilter(projectId, name)).map(toFilter);
}
