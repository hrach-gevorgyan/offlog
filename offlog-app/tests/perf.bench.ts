import { describe, test } from 'vitest';
import db, {
  createSpace, createProject, getDashboardData, getTasksForProject,
  searchAllTasks, invalidateTaskCache,
} from '../src/lib/db';

// Large-dataset performance validation and a version-over-version
// benchmark harness. Run with `npm run bench`
// (separate from `npm test` — benchmarks are slow and not pass/fail, so
// they don't belong in the regular gate). Compare the printed numbers
// release to release; there's no hardcoded threshold here since absolute
// timings depend on the machine running them, not on Offlog's code.
//
// Scoped to the three read paths docs/tech.md's Performance section already
// flags as scale-sensitive: getDashboardData() (every project's dashboard
// cards), getTasksForProject() (Kanban/List's main query), and
// searchAllTasks() (Global Search, re-run on every keystroke in the real
// app). Actual Svelte component render time isn't measurable yet — that's
// blocked on component test infrastructure.
// Vitest 5 runs a benchmark inside a test, through the test context's bench.
const bench = (name: string, fn: () => Promise<void>) =>
  test(name, async ({ bench: b }) => { await b(name, fn).run(); });

const TASK_COUNT = 3000; // mid-point of a realistic 1,000–5,000 estimate
const PROJECT_COUNT = 8;

let targetProjectId = '';

// Seeded lazily and awaited inside every bench, NOT in beforeAll: vitest does
// not run beforeAll in `vitest bench`, so this file previously measured an
// EMPTY database and its numbers meant nothing. Verified with a probe -- the
// bench body saw 0 documents. The seed cost lands in warmup, not the samples.
let ready: Promise<void> | null = null;
const seed = async () => {
  const space = await createSpace('Bench Space', '#6366f1');
  const projects = [];
  for (let i = 0; i < PROJECT_COUNT; i++) {
    projects.push(await createProject(space._id, `Bench Project ${i}`));
  }
  targetProjectId = projects[0]._id;

  // Bulk-insert directly rather than through createTask() one at a time —
  // this is stress-seeding the fixture, not part of what's being measured.
  const now = new Date().toISOString();
  const docs = [];
  for (let i = 0; i < TASK_COUNT; i++) {
    const proj = projects[i % PROJECT_COUNT];
    const col = proj.columns[i % proj.columns.length];
    docs.push({
      _id: `task:bench-${i}`, type: 'task', project_id: proj._id, space_id: space._id,
      column_id: col.id, title: `Bench task ${i} searchable-term`, body: '',
      priority: (i % 3) + 1, due_date: null, reminder_at: null, tags: [],
      position: i, deleted: false, archived: false,
      created_at: now, updated_at: now, source: 'pc',
    });
  }
  await db.bulkDocs(docs as any[]);
  invalidateTaskCache();
};
const ensure = () => (ready ??= seed());

describe(`read-path latency at ${TASK_COUNT}-task scale`, () => {
  // invalidateTaskCache() first, or these measure the in-memory task cache
  // rather than the query: cached, getDashboardData reports ~0.02ms for work
  // that costs tens of ms cold, and reports every database size as identical.
  bench('getDashboardData()', async () => { await ensure(); invalidateTaskCache(); await getDashboardData(); });
  bench('getTasksForProject() — one of 8 projects', async () => { await ensure(); invalidateTaskCache(); await getTasksForProject(targetProjectId); });
  bench('searchAllTasks() — common term', async () => { await ensure(); invalidateTaskCache(); await searchAllTasks('searchable-term'); });
  bench('getDashboardData() — warm cache', async () => { await ensure(); await getDashboardData(); });
});
