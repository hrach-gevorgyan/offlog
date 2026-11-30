import axe from 'axe-core';
import { expect } from 'vitest';

// Runs axe over a rendered component. jsdom has no layout or paint, so the
// rules that need them (colour contrast, target size) can't run here; the
// tokens' contrast is checked in app.css and by hand in both themes.
export async function expectNoAxeViolations(container: Element) {
  const result = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false }, region: { enabled: false } },
  });
  const found = result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`);
  expect(found).toEqual([]);
}
