import { afterEach, describe, expect, it } from 'vitest';
import { waitFor } from '@testing-library/svelte';
import { rememberFocus, placeFocus } from '../src/lib/phone/screenFocus';

const screen = (html: string) => {
  const el = document.body.appendChild(document.createElement('div'));
  el.innerHTML = html;
  return el;
};
afterEach(() => { document.body.innerHTML = ''; });

describe('phone screen focus', () => {
  it('a screen opened over another puts focus on its title', async () => {
    const root = screen('<h1>House</h1><button>Add</button>');
    placeFocus('k1', root, 'push');
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H1'));
    expect(root.querySelector('h1')!.tabIndex).toBe(-1);
  });

  it('Back puts focus on the control that opened the screen, once its list has filled in', async () => {
    const was = screen('<h1>Today</h1><button>a</button><button>b</button><button>c</button>');
    (was.querySelectorAll('button')[2] as HTMLElement).focus();
    rememberFocus('k2', was);
    was.remove();
    const again = screen('<h1>Today</h1>');
    placeFocus('k2', again, 'pop');
    await new Promise(r => setTimeout(r, 40));
    again.insertAdjacentHTML('beforeend', '<button>a</button><button>b</button><button>c</button>');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('c'));
  });

  it('leaves alone a screen that already put focus somewhere itself', async () => {
    const root = screen('<h1>Search</h1><input aria-label="Search">');
    (root.querySelector('input') as HTMLElement).focus();
    placeFocus('k3', root, 'push');
    await new Promise(r => setTimeout(r, 60));
    expect(document.activeElement?.tagName).toBe('INPUT');
  });

  it('a tab switch moves no focus', async () => {
    const root = screen('<h1>Agenda</h1>');
    placeFocus('k4', root, 'tab');
    await new Promise(r => setTimeout(r, 60));
    expect(document.activeElement).toBe(document.body);
  });
});
