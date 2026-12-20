import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';

const db = vi.hoisted(() => ({ createProject: vi.fn(), createProjectFromTemplate: vi.fn() }));
vi.mock('../src/lib/db', () => db);
vi.mock('../src/lib/store', async () => {
  const { writable } = await import('svelte/store');
  return { showError: vi.fn(), projects: writable([{ _id: 'project:a', name: 'Kitchen', space_id: 'space:s', columns: [] }]) };
});
import NewProjectForm from '../src/lib/desktop/sidebar/NewProjectForm.svelte';

afterEach(() => { cleanup(); db.createProject.mockReset(); });

// Tab from the name to "Copy from a project" closed the form or created an
// empty project, so the copy choice could not be reached by keyboard.
describe('NewProjectForm', () => {
  const open = () => {
    const onclose = vi.fn();
    const r = render(NewProjectForm, { spaceId: 'space:s', onclose });
    return { ...r, onclose, input: r.getByPlaceholderText('Project name…') as HTMLInputElement };
  };

  it('moving to "Copy from a project" keeps the form open and saves nothing', async () => {
    const { input, getByText, onclose } = open();
    await fireEvent.input(input, { target: { value: 'Garage' } });
    await fireEvent.focusOut(input, { relatedTarget: getByText('Copy from a project…') });
    expect(db.createProject).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });

  it('leaving the form saves the project', async () => {
    const { input } = open();
    await fireEvent.input(input, { target: { value: 'Garage' } });
    await fireEvent.focusOut(input);
    await vi.waitFor(() => expect(db.createProject).toHaveBeenCalledWith('space:s', 'Garage'));
  });

  it('Enter twice makes one project', async () => {
    db.createProject.mockImplementation(() => new Promise(r => setTimeout(r, 20)));
    const { input } = open();
    await fireEvent.input(input, { target: { value: 'Garage' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await new Promise(r => setTimeout(r, 40));
    expect(db.createProject).toHaveBeenCalledTimes(1);
  });

  // Create with no name closed the form, dropping the copy being set up.
  it('a copy being set up waits for its name', async () => {
    const { input, getByText, onclose } = open();
    await fireEvent.click(getByText('Copy from a project…'));
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onclose).not.toHaveBeenCalled();
    expect((getByText('Create') as HTMLButtonElement).getAttribute('aria-disabled')).toBe('true');
  });
});
