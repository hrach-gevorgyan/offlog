// The PC's code is 10 Crockford base32 characters (pairing.rs). Typing is
// forgiving: case, spaces and dashes don't matter, and O, I and L read as
// 0, 1 and 1. A 6-digit code from an older PC still pairs.
export function normalizePairingCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
export function isPairingCodeComplete(input: string): boolean {
  const c = normalizePairingCode(input);
  return /^[0-9A-HJKMNP-TV-Z]{10}$/.test(c) || /^\d{6}$/.test(c);
}
/** Shown in groups, like K7P2-9XQM-R4, so it is easy to read across. */
export function formatPairingCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}` : code;
}
