import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';

vi.mock('../src/lib/db', () => ({
  getTagColorOverrides: vi.fn().mockResolvedValue({}),
  ensureFreshTagColor: vi.fn().mockResolvedValue(undefined),
}));
import TagsField from '../src/lib/desktop/carddetail/TagsField.svelte';

afterEach(cleanup);

const chips = (c: HTMLElement) => [...c.querySelectorAll('.tag-name')].map(n => n.textContent);

describe('TagsField Backspace', () => {
  it('a fresh Backspace in the empty box takes the last tag off', async () => {
    const { container, getByLabelText } = render(TagsField, { tags: ['home', 'work'], allTags: [], projectTags: [] });
    await fireEvent.keyDown(getByLabelText('Add a tag'), { key: 'Backspace' });
    expect(chips(container)).toEqual(['home']);
  });

  // Holding Backspace to clear the typed word went on to delete every tag.
  it('a held Backspace takes no tags off', async () => {
    const { container, getByLabelText } = render(TagsField, { tags: ['home', 'work'], allTags: [], projectTags: [] });
    const input = getByLabelText('Add a tag');
    await fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
    await fireEvent.keyDown(input, { key: 'Backspace', repeat: true });
    expect(chips(container)).toEqual(['home', 'work']);
  });
});
