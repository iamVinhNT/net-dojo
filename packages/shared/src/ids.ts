import { z } from 'zod';

// Request values that may reach an argv pass these allow-lists (AGENTS.md invariants).
const LAB_ID_REGEX = /^[a-z][a-z0-9-]{2,58}$/;
// Node, interface and bridge names: docs/ARCHITECTURE.md "Schema lab". 15 characters is the Linux interface name limit.
const NODE_NAME_REGEX = /^[a-z][a-z0-9-]{0,14}$/;

export const LabId = z
  .string()
  .regex(
    LAB_ID_REGEX,
    'Invalid lab ID: must start with a lowercase letter, contain lowercase letters, digits, and hyphens, and be 3 to 59 characters',
  );
export type LabId = z.infer<typeof LabId>;

export const NodeName = z
  .string()
  .regex(
    NODE_NAME_REGEX,
    'Invalid node name: must start with a lowercase letter, contain lowercase letters, digits, and hyphens, and be 1 to 15 characters',
  )
  .refine((name) => !name.startsWith('sw-'), 'Invalid node name: the sw- prefix is reserved (D10)');
export type NodeName = z.infer<typeof NodeName>;

export const EnvName = z.enum(['sandbox', 'dind', 'k8s']);
export type EnvName = z.infer<typeof EnvName>;
