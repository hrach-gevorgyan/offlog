import { describe, expect, it, vi } from 'vitest';
import { rowTaps } from '../src/lib/phone/settings/rowTaps';

function page(html: string) {
  const node = document.createElement('div');
  node.innerHTML = html;
  document.body.append(node);
  rowTaps(node);
  const flip = vi.fn();
  node.querySelectorAll('.toggle-btn').forEach(b => b.addEventListener('click', flip));
  return { node, flip };
}

describe('a phone settings switch row', () => {
  it('flips from its label and from its explanation below', () => {
    const { node, flip } = page('<div class="setting-row"><div class="setting-label">High contrast</div><button class="toggle-btn"></button></div><p class="setting-hint">Stronger text.</p>');
    node.querySelector<HTMLElement>('.setting-label')!.click();
    node.querySelector<HTMLElement>('.setting-hint')!.click();
    expect(flip).toHaveBeenCalledTimes(2);
  });
  it('leaves an explanation that belongs to no switch alone, and a link in one', () => {
    const { node, flip } = page('<div class="setting-row"><div class="setting-label">Theme</div></div><p class="setting-hint">Follows the device. <a href="#x">More</a></p><div class="setting-row"><button class="toggle-btn"></button></div><p class="setting-hint b"><a href="#y">Link</a></p>');
    node.querySelector<HTMLElement>('.setting-hint')!.click();
    node.querySelector<HTMLElement>('.b a')!.click();
    expect(flip).not.toHaveBeenCalled();
  });
});
