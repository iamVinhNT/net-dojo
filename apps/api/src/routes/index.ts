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

export * from './registry.js';
export * from './health.js';
export * from './preflight.js';
export * from './labs.js';
export * from './progress.js';
export * from './env.js';
