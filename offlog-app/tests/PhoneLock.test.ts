import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';

const verifyAppLockPin = vi.fn(async (p: string) => p === '2580');
const verifyAppLockRecoveryCode = vi.fn(async (c: string) => c === 'ABCDE-12345');
const clearAppLockPin = vi.fn();
vi.mock('../src/config', () => ({
  verifyAppLockPin: (p: string) => verifyAppLockPin(p),
  verifyAppLockRecoveryCode: (c: string) => verifyAppLockRecoveryCode(c),
  clearAppLockPin: () => clearAppLockPin(),
  getAppLockHint: () => 'birds',
  hasAppLockRecoveryCode: () => true,
  isAppLockBiometricEnabled: () => false,
  isNativePlatform: () => false,
}));

import PhoneLock from '../src/lib/phone/PhoneLock.svelte';
import { expectNoAxeViolations } from './axe';

function renderLock() {
  const unlocked = vi.fn();
  const utils = render(PhoneLock, { props: { onunlocked: unlocked } } as any);
  return { ...utils, unlocked };
}
async function type(getByLabelText: (s: string) => HTMLElement, digits: string) {
  for (const d of digits) await fireEvent.click(getByLabelText(d));
}

describe('PhoneLock (keypad lock screen)', () => {
  beforeEach(() => { verifyAppLockPin.mockClear(); clearAppLockPin.mockClear(); localStorage.removeItem('offlog_app_lock_misses'); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('passes the automatic accessibility checks', async () => {
    const { container, findByText } = renderLock();
    await findByText('Offlog is locked');
    await expectNoAxeViolations(container);
  });

  it('has no text field, so no system keyboard rises', async () => {
    const { container, findByText } = renderLock();
    await findByText('Offlog is locked');
    expect(container.querySelector('input')).toBeNull();
  });

  it('unlocks the moment the right digits are in, with no Unlock button', async () => {
    const { findByLabelText, getByLabelText, unlocked } = renderLock();
    await findByLabelText('1');
    await type(getByLabelText, '2580');
    await waitFor(() => expect(unlocked).toHaveBeenCalledTimes(1));
  });

  it('a pause on wrong digits says so and clears them', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { findByLabelText, getByLabelText, findByText, getByRole, unlocked } = renderLock();
    await findByLabelText('1');
    await type(getByLabelText, '1111');
    await vi.advanceTimersByTimeAsync(1400);
    expect(await findByText("That isn't your PIN.")).toBeTruthy();
    expect(getByRole('img').getAttribute('aria-label')).toBe('0 of up to 8 digits entered');
    expect(unlocked).not.toHaveBeenCalled();
  });

  it('typing again clears the wrong message', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { findByLabelText, getByLabelText, findByText, queryByText } = renderLock();
    await findByLabelText('1');
    await type(getByLabelText, '1111');
    await vi.advanceTimersByTimeAsync(1400);
    await findByText("That isn't your PIN.");
    await fireEvent.click(getByLabelText('3'));
    expect(queryByText("That isn't your PIN.")).toBeNull();
  });

  // Deleting digits already checked and found wrong is a wrong try too, or
  // Backspace would allow guessing every PIN with no pause.
  it('deleting wrong digits counts toward the pause', async () => {
    const { findByLabelText, getByLabelText, findByText } = renderLock();
    await findByLabelText('1');
    for (const last of '123') {
      await type(getByLabelText, '111' + last);
      await waitFor(() => expect(verifyAppLockPin).toHaveBeenCalledWith('111' + last));
      await new Promise(r => setTimeout(r, 0));
      await fireEvent.click(getByLabelText('Delete a digit'));
      await fireEvent.click(getByLabelText('Delete a digit'));
      await fireEvent.click(getByLabelText('Delete a digit'));
      await fireEvent.click(getByLabelText('Delete a digit'));
    }
    expect(await findByText('Too many tries. Wait a few seconds.')).toBeTruthy();
    expect((getByLabelText('1') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a pause outlives closing and reopening the lock screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const first = renderLock();
    await first.findByLabelText('1');
    for (let i = 0; i < 3; i++) {
      await type(first.getByLabelText, '1111');
      await vi.advanceTimersByTimeAsync(1400);
    }
    first.unmount();
    const again = renderLock();
    expect(await again.findByText('Too many tries. Wait a few seconds.')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(3100);
    expect((again.getByLabelText('1') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Delete removes the last digit', async () => {
    const { findByLabelText, getByLabelText, getByRole } = renderLock();
    await findByLabelText('1');
    await type(getByLabelText, '12');
    await fireEvent.click(getByLabelText('Delete a digit'));
    expect(getByRole('img').getAttribute('aria-label')).toBe('1 of up to 8 digits entered');
  });

  it('the hint shows only when asked for', async () => {
    const { findByText, getByText, queryByText } = renderLock();
    await findByText('Show hint');
    expect(queryByText('Hint: birds')).toBeNull();
    await fireEvent.click(getByText('Show hint'));
    expect(getByText('Hint: birds')).toBeTruthy();
  });

  it('Show hint after a wrong PIN shows the hint', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { findByText, getByLabelText, getByText } = renderLock();
    await findByText('Show hint');
    await type(getByLabelText, '1111');
    await vi.advanceTimersByTimeAsync(1400);
    await findByText("That isn't your PIN.");
    await fireEvent.click(getByText('Show hint'));
    expect(getByText('Hint: birds')).toBeTruthy();
  });

  it('Forgot PIN: the right recovery code clears the lock and unlocks', async () => {
    const { findByText, getByText, getByLabelText, unlocked } = renderLock();
    await fireEvent.click(await findByText('Forgot PIN?'));
    await fireEvent.input(getByLabelText('Recovery code'), { target: { value: 'ABCDE-12345' } });
    await fireEvent.click(getByText('Unlock with code'));
    await waitFor(() => expect(unlocked).toHaveBeenCalled());
    expect(clearAppLockPin).toHaveBeenCalled();
  });

  it('Forgot PIN: a wrong code says so and keeps the lock', async () => {
    const { findByText, getByText, getByLabelText, unlocked } = renderLock();
    await fireEvent.click(await findByText('Forgot PIN?'));
    await fireEvent.input(getByLabelText('Recovery code'), { target: { value: 'nope' } });
    await fireEvent.click(getByText('Unlock with code'));
    expect(await findByText("That code doesn't match.")).toBeTruthy();
    expect(unlocked).not.toHaveBeenCalled();
    expect(clearAppLockPin).not.toHaveBeenCalled();
  });
});
