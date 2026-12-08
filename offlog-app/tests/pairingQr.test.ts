import { describe, expect, it } from 'vitest';
import { encodeQR } from 'qr';
import jsQR from 'jsqr';
import { pairingQrText, parsePairingQr } from '../src/lib/pairingQr';

const offer = { code: 'K7P29XQMR4', name: "Ana's PC & más", port: 53124, addresses: ['192.168.1.20', '10.0.0.5'] };
const text = (over: object) => pairingQrText({ ...offer, ...over });

describe('pairing QR', () => {
  it('survives being drawn and read back from pixels', () => {
    const rows = encodeQR(pairingQrText(offer), 'raw', { ecc: 'low', border: 4 });
    const scale = 6, side = rows.length * scale;
    const data = new Uint8ClampedArray(side * side * 4).fill(255);
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      if (rows[Math.floor(y / scale)][Math.floor(x / scale)]) data.set([24, 26, 32], (y * side + x) * 4);
    }
    expect(parsePairingQr(jsQR(data, side, side)!.data)).toEqual(offer);
  });

  it('refuses any other QR', () => {
    for (const t of ['', 'https://offlog.io', 'WIFI:S:home;;', 'offlog-pair:2?' + text({}).split('?')[1]]) expect(parsePairingQr(t)).toBeNull();
    expect(parsePairingQr(text({ code: 'K7P2' }))).toBeNull();
    for (const port of [0, 70000, 1.5, NaN]) expect(parsePairingQr(text({ port }))).toBeNull();
  });

  it('only ever points at a computer on the local network', () => {
    for (const a of ['8.8.8.8', '127.0.0.1', '172.32.0.1', '100.128.0.1', '192.168.1.999', 'evil.example', '192.168.1.1@evil.example', '']) {
      expect(parsePairingQr(text({ addresses: [a] }))).toBeNull();
    }
    for (const a of ['10.1.2.3', '172.16.0.9', '172.31.0.9', '192.168.0.2', '100.64.0.1']) {
      expect(parsePairingQr(text({ addresses: ['8.8.8.8', a] }))!.addresses).toEqual([a]);
    }
  });
});
