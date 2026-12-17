import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { waitFor } from '@testing-library/svelte';
import { actions, phoneSized, push, stack, switchTab, tab, takeQueuedAdd } from '../src/lib/phone/nav';
import { keepForPhoneLayout, keepOpen, reopen, takeRestoredDraft, watchTyped, type QuickDraft } from '../src/lib/phone/reopen';

const quickAdd = vi.fn();
const screens = () => get(stack).map(s => [s.k, 'id' in s ? s.id : 'page' in s ? s.page : ''].join(' ').trim());
beforeEach(async () => { switchTab('home'); await new Promise(r => setTimeout(r, 20)); localStorage.clear(); quickAdd.mockReset(); actions.quickAdd = quickAdd; });

describe('brought back after Android closed the app', () => {
  it('puts back the tab, the screens over it and what was being added', async () => {
    switchTab('agenda');
    push({ k: 'project', id: 'project:a' }); push({ k: 'task', id: 'task:b' });
    const draft: QuickDraft = { text: 'Buy pai', body: 'oat', pickedDue: null, pickedPriority: 3, pickedReminder: '2030-01-01T09:00:00.000Z', addedTags: ['shop'], removedTags: [], from: { projectId: 'project:a', columnId: 'col:2', dueDate: null } };
    const done = watchTyped(() => draft);
    keepOpen(); done();
    switchTab('home'); await new Promise(r => setTimeout(r, 20));
    reopen();
    expect(get(tab)).toBe('agenda');
    expect(screens()).toEqual(['agenda', 'project project:a', 'task task:b']);
    expect(quickAdd).toHaveBeenCalledTimes(1);
    expect([takeRestoredDraft(), takeRestoredDraft()]).toEqual([draft, null]);
    history.back(); // each has its own step back
    await waitFor(() => expect(screens()).toEqual(['agenda', 'project project:a']));
  });

  it('happens once, and with nothing kept or something unreadable stays on Home', () => {
    push({ k: 'set', page: 'sync' });
    keepOpen();
    switchTab('home');
    reopen(); switchTab('home'); reopen();
    expect(screens()).toEqual(['home']);
    for (const bad of ['{', '{"tab":"nowhere"}', 'null']) { localStorage.setItem('offlog_phone_open', bad); reopen(); }
    expect(screens()).toEqual(['home']);
    expect(quickAdd).not.toHaveBeenCalled();
  });
});

it('a draft kept before an update, as plain text, still comes back', () => {
  localStorage.setItem('offlog_phone_open', JSON.stringify({ tab: 'home', screens: [], adding: 'Buy pai' }));
  reopen();
  expect(quickAdd).toHaveBeenCalledTimes(1);
  expect(takeRestoredDraft()).toEqual({ text: 'Buy pai' });
});

it('a draft kept for the next phone layout queues Quick add for it', () => {
  keepForPhoneLayout({ text: 'Stretch' });
  expect(takeQueuedAdd()).toEqual({ due: null, shared: null });
  expect(takeRestoredDraft()).toEqual({ text: 'Stretch' });
});

it('a phone stays a phone and a tablet a tablet, whichever way it is turned', () => {
  for (const [w, h, phone] of [[412, 915, true], [360, 640, true], [600, 960, false], [673, 841, false], [800, 1280, false]] as const) {
    expect([phoneSized(w, h, w), phoneSized(h, w, h)], `${w}x${h}`).toEqual([phone, phone]);
  }
  expect(phoneSized(800, 1280, 400)).toBe(true); // a narrow split-screen window
});
