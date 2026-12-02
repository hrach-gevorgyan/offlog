import { get, writable } from 'svelte/store';

interface ConfirmRequest {
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  checkbox?: ConfirmCheckbox;
  resolve: (v: boolean) => void;
}

// A tick-box under the message; the dialog writes its state back into the
// caller's object, read once the promise settles.
export interface ConfirmCheckbox { label: string; checked: boolean }

export const confirmRequest = writable<ConfirmRequest | null>(null);

// Promise-based replacement for window.confirm() — resolves true/false once
// the user picks an option in <ConfirmDialog/> (mounted once at the App.svelte
// root). Native confirm() renders as a jarring out-of-app browser dialog with
// no styling control; this keeps destructive-action confirmation inside the
// app's own visual language.
export function confirmAction(
  message: string,
  opts: { confirmLabel?: string; cancelLabel?: string; danger?: boolean; checkbox?: ConfirmCheckbox } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    // Any second confirmAction() call while a previous request is still
    // unanswered (a fast double-click on a confirm-gated button, say) would
    // otherwise overwrite confirmRequest and leave the first caller's
    // `await confirmAction(...)` hanging forever -- ConfirmDialog.svelte only
    // ever resolves the store's *current* value. Resolve the stale pending
    // request false first, as an implicit cancel, so no caller is left
    // waiting on a promise nothing will settle.
    const prev = get(confirmRequest);
    if (prev) prev.resolve(false);
    confirmRequest.set({
      message,
      confirmLabel: opts.confirmLabel ?? 'Confirm',
      cancelLabel: opts.cancelLabel ?? 'Cancel',
      danger: opts.danger ?? false,
      checkbox: opts.checkbox,
      resolve,
    });
  });
}
