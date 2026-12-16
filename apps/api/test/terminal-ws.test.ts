import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { rewriteFirstClientFrame } from '../src/terminal/first-frame.js';
import { verifyUpgradeGuards, GUARD_ERROR_CODES } from '../src/server/index.js';

function makeMaskedTextFrame(payload: string, opts: { fin?: boolean; rsv?: number; opcode?: number } = {}): Buffer {
  const payloadBuf = Buffer.from(payload, 'utf8');
  const maskKey = crypto.randomBytes(4);
  const finBit = opts.fin === false ? 0 : 0x80;
  const rsvBits = opts.rsv ?? 0;
  const opcode = opts.opcode ?? 0x1;
  let header: Buffer;
  if (payloadBuf.length <= 125) {
    header = Buffer.alloc(6);
    header[0] = finBit | rsvBits | opcode;
    header[1] = 0x80 | payloadBuf.length;
    maskKey.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = finBit | rsvBits | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payloadBuf.length, 2);
    maskKey.copy(header, 4);
  }
  const masked = Buffer.alloc(payloadBuf.length);
  for (let i = 0; i < payloadBuf.length; i++) {
    masked[i] = payloadBuf[i]! ^ maskKey[i % 4]!;
  }
  return Buffer.concat([header, masked]);
}

function decodeMaskedFrame(frame: Buffer): string {
  const len7 = frame[1]! & 0x7f;
  let offset = 2;
  let len = len7;
  if (len7 === 126) {
    len = frame.readUInt16BE(2);
    offset = 4;
  }
  const maskKey = frame.subarray(offset, offset + 4);
  const data = frame.subarray(offset + 4, offset + 4 + len);
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) {
    out[i] = data[i]! ^ maskKey[i % 4]!;
  }
  return out.toString('utf8');
}

describe('Terminal First Frame & Upgrade Guards', () => {
  it('rewrites valid first frame and injects base64 AuthToken, overriding client AuthToken', () => {
    const frame = makeMaskedTextFrame(JSON.stringify({ columns: 80, rows: 24, AuthToken: 'spoofed' }));
    const res = rewriteFirstClientFrame(frame, 'netdojo:secret123');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const decoded = JSON.parse(decodeMaskedFrame(res.frame));
    expect(decoded).toEqual({
      columns: 80,
      rows: 24,
      AuthToken: Buffer.from('netdojo:secret123', 'utf8').toString('base64'),
    });
  });

  it('rejects fragmented, non-text, RSV-set, unmasked, oversized, or non-JSON initial frames', () => {
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('{}', { fin: false }), 'c').ok).toBe(false);
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('{}', { opcode: 0x2 }), 'c').ok).toBe(false);
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('{}', { rsv: 0x40 }), 'c').ok).toBe(false);
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('not-json'), 'c').ok).toBe(false);
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('[]'), 'c').ok).toBe(false);
    expect(rewriteFirstClientFrame(makeMaskedTextFrame('{"a":"' + 'x'.repeat(1100) + '"}'), 'c').ok).toBe(false);

    const unmasked = Buffer.from([0x81, 0x02, 0x7b, 0x7d]);
    expect(rewriteFirstClientFrame(unmasked, 'c').ok).toBe(false);
  });

  it('verifyUpgradeGuards enforces Host, Sec-Fetch-Site, Origin, and allowDevOrigins', () => {
    expect(
      verifyUpgradeGuards({
        hostHeader: 'evil.com:4100',
        originHeader: 'http://127.0.0.1:4100',
        secFetchSiteHeader: 'same-origin',
        port: 4100,
        allowDevOrigins: true,
        hasToken: true,
      }),
    ).toMatchObject({ ok: false, statusCode: 403, code: GUARD_ERROR_CODES.FORBIDDEN_HOST });

    expect(
      verifyUpgradeGuards({
        hostHeader: '127.0.0.1:4100',
        originHeader: 'http://127.0.0.1:4100',
        secFetchSiteHeader: 'cross-site',
        port: 4100,
        allowDevOrigins: true,
        hasToken: true,
      }),
    ).toMatchObject({ ok: false, statusCode: 403, code: GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE });

    expect(
      verifyUpgradeGuards({
        hostHeader: '127.0.0.1:4100',
        originHeader: 'http://127.0.0.1:5273',
        secFetchSiteHeader: 'same-site',
        port: 4100,
        allowDevOrigins: true,
        hasToken: true,
      }),
    ).toMatchObject({ ok: false, statusCode: 403, code: GUARD_ERROR_CODES.FORBIDDEN_CROSS_SITE });

    expect(
      verifyUpgradeGuards({
        hostHeader: '127.0.0.1:4100',
        originHeader: 'http://127.0.0.1:5273',
        secFetchSiteHeader: undefined,
        port: 4100,
        allowDevOrigins: true,
        hasToken: true,
      }),
    ).toEqual({ ok: true });

    expect(
      verifyUpgradeGuards({
        hostHeader: '127.0.0.1:4100',
        originHeader: 'http://127.0.0.1:5273',
        secFetchSiteHeader: undefined,
        port: 4100,
        allowDevOrigins: false,
        hasToken: true,
      }),
    ).toMatchObject({ ok: false, statusCode: 403, code: GUARD_ERROR_CODES.FORBIDDEN_ORIGIN });
  });
});
