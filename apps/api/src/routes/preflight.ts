import { runPreflight, type PreflightProbes, type PreflightReport } from '../preflight/index.js';
import type { RouteDefinition } from './registry.js';

let probeOverrides: Partial<PreflightProbes> = {};

/** Test seam: fake probes for the route. */
export function setPreflightProbes(p: Partial<PreflightProbes>): void {
  probeOverrides = p;
}

export const preflightRoute: RouteDefinition<unknown, unknown, unknown, PreflightReport> = {
  method: 'GET',
  path: '/api/preflight',
  mutating: false,
  handler: async () => runPreflight(probeOverrides),
};
