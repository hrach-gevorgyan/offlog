import { describe, expect, it } from 'vitest';
import { plainOverInternet } from '../src/lib/pairingQr';

// An http:// server on the internet was saved without a word: the sync
// password and readable tasks would cross the internet as plain text.
describe('plainOverInternet', () => {
  it('is true only for http:// outside the home network', () => {
    expect(plainOverInternet('http://sync.example.com/offlog')).toBe(true);
    expect(plainOverInternet('http://203.0.113.5:5984/offlog')).toBe(true);
    for (const ok of ['https://sync.example.com/offlog', 'http://192.168.1.20:5984/offlog', 'http://nas.local:5984/offlog', 'http://10.0.0.4/offlog', 'http://localhost:5984/offlog', 'not a url']) {
      expect(plainOverInternet(ok)).toBe(false);
    }
  });
});
