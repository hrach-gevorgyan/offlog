import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/svelte';

vi.mock('../src/lib/theme', () => ({ claimStatusBar: () => ({ release: () => {} }) }));

import TopBar from '../src/lib/phone/TopBar.svelte';

describe('phone TopBar', () => {
  it('every screen header is the same glass panel, with its line under the title inside it', () => {
    const { container } = render(TopBar, { props: { title: 'Appearance', sub: 'How Offlog looks' } });
    const panel = container.querySelector('.stage > .head.glass') as HTMLElement;
    expect(panel.querySelector('h1')?.textContent).toBe('Appearance');
    expect(panel.querySelector('.sub')?.textContent).toBe('How Offlog looks');
  });

  it('only the bare bar (the task screen lays out its own top) goes without the panel', () => {
    const { container } = render(TopBar, { props: { title: 'A task', bare: true } });
    expect(container.querySelector('.glass')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('A task');
  });
});
