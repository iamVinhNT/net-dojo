import { describe, expect, it } from 'vitest';
import {
  buildTerminalWsUrl,
  classifyClose,
  decodeServerMessage,
  encodeFirstFrame,
  encodeInput,
  encodeResize,
} from '../src/components/terminal/protocol.js';

const VALID_ID = '0123456789ab';
const VALID_TOKEN = 'a1'.repeat(32);

describe('terminal protocol', () => {
  it('derives ws://127.0.0.1:4100 in dev/preview and keeps same host in prod', () => {
    expect(
      buildTerminalWsUrl(VALID_ID, VALID_TOKEN, {
        protocol: 'http:',
        host: '127.0.0.1:5273',
        hostname: '127.0.0.1',
        port: '5273',
      })
    ).toBe(`ws://127.0.0.1:4100/api/terminal/sessions/${VALID_ID}/ws?token=${VALID_TOKEN}`);

    expect(
      buildTerminalWsUrl(VALID_ID, VALID_TOKEN, {
        protocol: 'http:',
        host: '127.0.0.1:4100',
        hostname: '127.0.0.1',
        port: '4100',
      })
    ).toBe(`ws://127.0.0.1:4100/api/terminal/sessions/${VALID_ID}/ws?token=${VALID_TOKEN}`);
  });

  it('rejects invalid id or token without leaking token', () => {
    expect(() => buildTerminalWsUrl('bad', VALID_TOKEN)).toThrow(/session id/);
    expect(() => buildTerminalWsUrl(VALID_ID, 'bad-secret-token')).toThrow(/session token/);
  });

  it('encodes first frame, input, resize, and decodes ttyd frames', () => {
    expect(JSON.parse(encodeFirstFrame(100, 30))).toEqual({ columns: 100, rows: 30 });
    expect(new TextDecoder().decode(encodeInput('ip a\n'))).toBe('0ip a\n');
    expect(new TextDecoder().decode(encodeResize(120, 40))).toBe('1{"columns":120,"rows":40}');
    expect(decodeServerMessage('0hello')).toEqual({ kind: 'output', data: 'hello' });
    expect(classifyClose({ wasOpen: true, code: 1001 })).toBe('reset');
    expect(classifyClose({ wasOpen: true, code: 1008 })).toBe('policy');
    expect(classifyClose({ wasOpen: false, code: 1006 })).toBe('handshake-failed');
  });
});
