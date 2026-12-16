import { registerRoute } from './registry.js';
import { healthRoute } from './health.js';
import { preflightRoute } from './preflight.js';
import { getLabsRoute, getLabDetailRoute } from './labs.js';
import { getEnvRoute, deleteEnvRoute } from './env.js';

registerRoute(healthRoute);
registerRoute(preflightRoute);
registerRoute(getLabsRoute);
registerRoute(getLabDetailRoute);
registerRoute(getEnvRoute);
registerRoute(deleteEnvRoute);

export * from './registry.js';
export * from './health.js';
export * from './preflight.js';
export * from './labs.js';
export * from './env.js';
