import { registerRoute } from './registry.js';
import { healthRoute } from './health.js';
import { preflightRoute } from './preflight.js';
import {
  checkLabRoute,
  getLabDetailRoute,
  getLabsRoute,
  hintLabRoute,
  resetLabRoute,
  solutionLabRoute,
  startLabRoute,
} from './labs.js';
import { getProgressRoute } from './progress.js';
import { getEnvRoute, deleteEnvRoute } from './env.js';
import { getTopologyRoute } from './topology.js';
import {
  postTerminalSessionRoute,
  getTerminalSessionsRoute,
  deleteTerminalSessionRoute,
  getTerminalWsRoute,
} from './terminal.js';

registerRoute(healthRoute);
registerRoute(preflightRoute);
registerRoute(getLabsRoute);
registerRoute(getLabDetailRoute);
registerRoute(startLabRoute);
registerRoute(checkLabRoute);
registerRoute(resetLabRoute);
registerRoute(hintLabRoute);
registerRoute(solutionLabRoute);
registerRoute(getProgressRoute);
registerRoute(getEnvRoute);
registerRoute(deleteEnvRoute);
registerRoute(getTopologyRoute);
registerRoute(postTerminalSessionRoute);
registerRoute(getTerminalSessionsRoute);
registerRoute(deleteTerminalSessionRoute);
registerRoute(getTerminalWsRoute);

export * from './registry.js';
export * from './health.js';
export * from './preflight.js';
export * from './labs.js';
export * from './progress.js';
export * from './env.js';
export * from './topology.js';
export * from './terminal.js';
