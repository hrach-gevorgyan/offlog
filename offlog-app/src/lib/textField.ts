// Where typing happens. The notes editor is contenteditable="plaintext-only",
// so a check for "true" alone misses it: no Cut/Copy/Paste menu, no text
// selection, and a paste from Office became a picture instead of text.
export const TEXT_FIELD = 'input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea, [contenteditable]:not([contenteditable="false"])';

export const isTextField = (el: EventTarget | null): boolean =>
  typeof Element !== 'undefined' && el instanceof Element && !!el.closest(TEXT_FIELD);
