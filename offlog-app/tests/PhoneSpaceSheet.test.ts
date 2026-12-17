import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/svelte';
import type { SpaceDoc } from '../src/lib/types';

vi.mock('../src/lib/db', () => ({
  createSpace: vi.fn(), updateSpace: vi.fn(), reorderSpaces: vi.fn(), deleteSpace: vi.fn(),
  findSpacesByName: vi.fn().mockResolvedValue([]),
}));
vi.mock('../src/lib/store', async (orig) => ({ ...(await orig<object>()), showError: vi.fn() }));

import SpaceSheet from '../src/lib/phone/settings/organize/SpaceSheet.svelte';

afterEach(cleanup);

const space = (o: Partial<SpaceDoc>): SpaceDoc => ({
  _id: 'space:x', type: 'space', name: 'X', color: '#6366f1', position: 1,
  updated_at: '2026-03-01T00:00:00.000Z', source: 'PC', ...o,
});
const checked = () => [...document.querySelectorAll('[role="radio"][aria-checked="true"]')].map(b => b.getAttribute('aria-label')).filter(l => l?.startsWith('Icon '));

describe('SpaceSheet icon choice', () => {
  // A seeded space without an icon field shows its own glyph, not the folder.
  it('marks the icon the space really shows', () => {
    const s = space({ _id: 'space:work', name: 'Work' });
    render(SpaceSheet, { props: { id: s._id, items: [s] } });
    expect(checked()).toEqual(['Icon briefcase']);
  });

  it('marks nothing when the shown glyph is not one of the choices', () => {
    const s = space({ _id: 'space:unsorted', name: 'Unsorted' });
    render(SpaceSheet, { props: { id: s._id, items: [s] } });
    expect(checked()).toEqual([]);
  });

  it('marks the stored icon', () => {
    const s = space({ icon: 'paw' });
    render(SpaceSheet, { props: { id: s._id, items: [s] } });
    expect(checked()).toEqual(['Icon paw']);
  });
});
