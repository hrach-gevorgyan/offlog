import { isPairingCodeComplete, normalizePairingCode } from './pairingCode';

// What the PC's pairing QR holds: the same one-time code as on screen, plus
// where to send it, so a phone that can't find the PC over mDNS still pairs.
export interface PairingOffer {
  code: string;
  name: string;
  port: number;
  addresses: string[];
}

const PREFIX = 'offlog-pair:1?';

// The name is cut short: a non-Latin letter costs six characters here, and a
// fuller QR is harder to scan.
export function pairingQrText(o: PairingOffer): string {
  return PREFIX + new URLSearchParams({ c: o.code, p: String(o.port), a: o.addresses.join(','), n: o.name.slice(0, 24) });
}

// Home and office ranges, plus 100.64/10 (Tailscale). A code naming a public
// address is refused, so a planted QR can't point pairing at the internet.
export function isLocalAddress(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some(n => n > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** A computer on this network, as opposed to a server on the internet. */
export function isLanUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return isLocalAddress(host) || host.endsWith('.local') || (!host.includes('.') && host !== 'localhost');
  } catch { return false; }
}

// http:// to an address outside the home network: the sync password and the
// (readable) tasks would cross the internet as plain text.
export function plainOverInternet(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !isLanUrl(url) && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch { return false; }
}
export const PLAIN_INTERNET_WARNING = 'This address is on the internet and starts with http://, so your sync password and tasks would travel unencrypted. Use https:// if the server offers it. Use this address anyway?';

/** Null for any QR that isn't an Offlog PC's. */
export function parsePairingQr(text: string): PairingOffer | null {
  if (!text.startsWith(PREFIX)) return null;
  const q = new URLSearchParams(text.slice(PREFIX.length));
  const code = normalizePairingCode(q.get('c') ?? '');
  const port = Number(q.get('p'));
  const addresses = (q.get('a') ?? '').split(',').filter(isLocalAddress).slice(0, 4);
  if (!isPairingCodeComplete(code) || !Number.isInteger(port) || port < 1 || port > 65535 || !addresses.length) return null;
  return { code, port, addresses, name: (q.get('n') ?? '').slice(0, 60) || 'Your computer' };
}
