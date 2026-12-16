import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The app loads public/pouchdb.js; the tests import the package. A bump that
// forgets the copy would test a version nobody gets.
it('ships the PouchDB the tests run on', () => {
  const norm = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim();
  expect(norm('public/pouchdb.js') === norm('node_modules/pouchdb/dist/pouchdb.min.js')).toBe(true);
});
