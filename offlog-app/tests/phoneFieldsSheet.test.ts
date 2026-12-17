import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import FieldsSheet from '../src/lib/phone/task/FieldsSheet.svelte';
import type { CustomFieldDef, TaskDoc } from '../src/lib/types';

afterEach(cleanup);

// A field removed on another device kept its value on the task, and saving
// any field wrote it back.
describe('phone Fields sheet', () => {
  it('saves only values of fields that still exist', async () => {
    const save = vi.fn();
    const fields = [{ id: 'field:hours', name: 'Hours', type: 'number' }] as CustomFieldDef[];
    const task = { _id: 'task:t', custom_values: { 'field:hours': 2, 'field:gone': 'old' } } as Partial<TaskDoc> as TaskDoc;
    const { getByLabelText } = render(FieldsSheet, { task, fields, save });
    const box = getByLabelText('Hours') as HTMLInputElement;
    await fireEvent.change(box, { target: { value: '5' } });
    expect(save).toHaveBeenCalledWith({ custom_values: { 'field:hours': 5 } }, 'Could not save the field. Please try again.');
  });
});
