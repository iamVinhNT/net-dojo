import { z } from 'zod';
import { EnvName, NodeName } from './ids.js';

// Terminal sessions (docs/ARCHITECTURE.md "Terminal"); protocol copied from Kube Dojo ce7085b.

export const TERMINAL_ERROR_CODES = {
  ENV_NOT_READY: 'ENV_NOT_READY',
  TERMINAL_BUSY: 'TERMINAL_BUSY',
  TERMINAL_START_FAILED: 'TERMINAL_START_FAILED',
  TERMINAL_NOT_FOUND: 'TERMINAL_NOT_FOUND',
  TERMINAL_TOKEN_INVALID: 'TERMINAL_TOKEN_INVALID',
} as const;

/** At most this many terminal sessions at once. */
export const MAX_TERMINAL_SESSIONS = 4;

export const CreateTerminalSessionRequest = z.strictObject({ env: EnvName, node: NodeName });
export type CreateTerminalSessionRequest = z.infer<typeof CreateTerminalSessionRequest>;

export const TerminalSessionSummary = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{12,64}$/),
  env: EnvName,
  node: NodeName,
  token: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type TerminalSessionSummary = z.infer<typeof TerminalSessionSummary>;
export const TerminalSessionsResponse = z.array(TerminalSessionSummary);
