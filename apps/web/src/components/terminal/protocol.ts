// Client side of the Net Dojo terminal sub-protocol (apps/api/src/terminal/PROTOCOL.md).
// Pure functions only: no DOM, no xterm, so they are easy to test.

export const SESSION_ID_RE = /^[0-9a-f]{12,64}$/;
export const SESSION_TOKEN_RE = /^[0-9a-f]{64}$/;
export const TERMINAL_SUBPROTOCOLS = ['tty'] as const;

const API_DEV_PORT = '4100';
const VITE_PORTS = new Set(['5273', '5280']);
const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;
const encoder = new TextEncoder();

export class TerminalProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerminalProtocolError';
  }
}

/**
 * Derive the WebSocket URL from page location / config (never from response data).
 * In Vite dev (5273) and preview (5280), Vite does not proxy WebSockets, so the browser
 * connects directly to the API port (4100) on the same loopback hostname.
 */
export function buildTerminalWsUrl(
  id: string,
  token: string,
  loc: Pick<Location, 'protocol' | 'host' | 'hostname' | 'port'> = window.location
): string {
  if (!SESSION_ID_RE.test(id)) {
    throw new TerminalProtocolError('Terminal session id has an unexpected format.');
  }
  if (!SESSION_TOKEN_RE.test(token)) {
    throw new TerminalProtocolError('Terminal session token has an unexpected format.');
  }
  const scheme = loc.protocol === 'https:' ? 'wss' : 'ws';
  const host = VITE_PORTS.has(loc.port)
    ? `${loc.hostname || '127.0.0.1'}:${API_DEV_PORT}`
    : loc.host;
  return `${scheme}://${host}/api/terminal/sessions/${id}/ws?token=${token}`;
}

function sanitizeSize(columns: number, rows: number): { columns: number; rows: number } {
  const ok = (n: number) => Number.isInteger(n) && n > 0 && n < 10_000;
  return {
    columns: ok(columns) ? columns : DEFAULT_COLUMNS,
    rows: ok(rows) ? rows : DEFAULT_ROWS,
  };
}

/** First frame, sent as a text frame within 5 s of the upgrade. Never carries AuthToken. */
export function encodeFirstFrame(columns: number, rows: number): string {
  return JSON.stringify(sanitizeSize(columns, rows));
}

/** ttyd framing, client to server: '0' + terminal input. */
export function encodeInput(data: string): Uint8Array {
  return encoder.encode(`0${data}`);
}

/** ttyd framing, client to server: '1' + JSON resize. */
export function encodeResize(columns: number, rows: number): Uint8Array {
  return encoder.encode(`1${JSON.stringify(sanitizeSize(columns, rows))}`);
}

export type ServerMessage =
  | { kind: 'output'; data: string | Uint8Array }
  | { kind: 'title' }
  | { kind: 'preferences' }
  | { kind: 'unknown' };

/** ttyd framing, server to client: '0' output, '1' title, '2' preferences. */
export function decodeServerMessage(data: ArrayBuffer | string): ServerMessage {
  if (typeof data === 'string') {
    if (data.length === 0) return { kind: 'unknown' };
    switch (data[0]) {
      case '0':
        return { kind: 'output', data: data.slice(1) };
      case '1':
        return { kind: 'title' };
      case '2':
        return { kind: 'preferences' };
      default:
        return { kind: 'unknown' };
    }
  }
  const bytes = new Uint8Array(data);
  if (bytes.length === 0) return { kind: 'unknown' };
  switch (bytes[0]) {
    case 0x30:
      return { kind: 'output', data: bytes.subarray(1) };
    case 0x31:
      return { kind: 'title' };
    case 0x32:
      return { kind: 'preferences' };
    default:
      return { kind: 'unknown' };
  }
}

export type CloseKind = 'policy' | 'reset' | 'handshake-failed' | 'ended';

export function classifyClose(info: { wasOpen: boolean; code: number }): CloseKind {
  if (info.code === 1008) return 'policy';
  if (info.code === 1001) return 'reset';
  return info.wasOpen ? 'ended' : 'handshake-failed';
}
