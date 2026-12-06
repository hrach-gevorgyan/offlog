import { expect, it } from 'vitest';
import { dropIndex, moveItem } from '../src/lib/shared/stepOrder';

it('moveItem moves one and keeps the rest in order', () => {
  expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
  expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  for (const to of [1, -1, 3]) expect(moveItem(['a', 'b', 'c'], 1, to)).toBeNull();
});

it('dropIndex lands where the pointer is', () => {
  const rows = [0, 1, 2].map(i => ({ getBoundingClientRect: () => ({ top: i * 30 }), offsetHeight: 30 }) as unknown as HTMLElement);
  expect([5, 40, 50, 200].map(y => dropIndex(rows, 3, y, 0))).toEqual([0, 0, 1, 2]);
  expect([5, 40, 200].map(y => dropIndex(rows, 3, y, 2))).toEqual([0, 1, 2]);
  expect(dropIndex([...rows, rows[0]], 3, 200, 0)).toBe(2); // a row left over from a longer list
});
