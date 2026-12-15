import { z } from 'zod';
import { LabId } from './ids.js';

// .data/progress.json (docs/ARCHITECTURE.md "Data"). Written atomically; a file that does not parse
// is reported, never overwritten.

export const LabProgress = z.strictObject({
  passedAt: z.iso.datetime().optional(),
  /** Passed after opening a hint or the solution. */
  assisted: z.boolean(),
  attempts: z.number().int().min(0),
  lastCheckAt: z.iso.datetime().optional(),
});
export type LabProgress = z.infer<typeof LabProgress>;

export const ProgressFile = z.strictObject({
  version: z.literal(1),
  labs: z.record(LabId, LabProgress),
});
export type ProgressFile = z.infer<typeof ProgressFile>;

export const ProgressResponse = ProgressFile;
