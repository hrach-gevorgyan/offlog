import { describe, expect, it, vi } from 'vitest';
import { needsInput } from '../src/lib/shared/needsInput';

function setup(why: string | false) {
  const input = document.createElement('input');
  input.placeholder = 'Project name';
  const button = document.createElement('button');
  const onclick = vi.fn();
  button.addEventListener('click', onclick);
  document.body.append(input, button);
  const action = needsInput(button, { why, field: () => input });
  return { input, button, onclick, action };
}

describe('needsInput', () => {
  it('a button waiting for its field looks dimmed but stays tappable, and a tap points at the field and says why', () => {
    const { input, button, onclick } = setup('Name the project first');
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    expect(onclick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
    expect(input.placeholder).toBe('Name the project first');
    expect(input.classList.contains('needs-nudge')).toBe(true);
  });

  it('typing puts the field back as it was', () => {
    const { input, button } = setup('Name the project first');
    button.click();
    input.dispatchEvent(new Event('input'));
    expect(input.placeholder).toBe('Project name');
    expect(input.classList.contains('needs-nudge')).toBe(false);
  });

  it('once the field is filled the button acts normally', () => {
    const { button, onclick, action } = setup('Name the project first');
    action.update({ why: false });
    expect(button.getAttribute('aria-disabled')).toBeNull();
    button.click();
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('with no field to point at, it runs onblocked instead', () => {
    const button = document.createElement('button');
    const onblocked = vi.fn();
    needsInput(button, { why: 'Pick a project first', onblocked });
    button.click();
    expect(onblocked).toHaveBeenCalledTimes(1);
  });
});
