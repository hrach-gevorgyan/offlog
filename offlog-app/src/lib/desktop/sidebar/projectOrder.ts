import type { ProjectDoc } from '../../types';

// Pinned projects float to the top, same convention as
// TaskDoc.pinned elsewhere in the app — otherwise stable in whatever
// order getProjects() already returns (by position).
export function projectsForSpace(spaceId: string, all: ProjectDoc[]): ProjectDoc[] {
  return all.filter(p => p.space_id === spaceId).sort((a, b) => (!!b.pinned) === (!!a.pinned) ? 0 : b.pinned ? 1 : -1);
}
