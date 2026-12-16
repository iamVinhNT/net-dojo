import type { CloseKind } from './protocol.js';

export type TerminalConnectionState =
  | { kind: 'connecting' }
  | { kind: 'open' }
  | { kind: 'closed'; code: number }
  | { kind: 'error'; message: string };

export interface TerminalClosedInfo {
  kind: CloseKind;
  code: number;
}
