import type { ProjectDoc, SpaceDoc } from '../types';
import { soften } from '../tagColors';

// Projects under their spaces, in sidebar order, for a project picker. Any
// whose space is missing come last, unnamed.
export function groupProjects(spaces: SpaceDoc[], projects: ProjectDoc[]) {
  return [
    ...[...spaces].sort((a, b) => a.position - b.position)
      .map(s => ({ id: s._id, name: s.name, dot: soften(s.color), items: projects.filter(p => p.space_id === s._id) })),
    { id: '', name: '', dot: '', items: projects.filter(p => !spaces.some(s => s._id === p.space_id)) },
  ].filter(g => g.items.length);
}
