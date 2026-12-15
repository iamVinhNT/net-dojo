import { registerRoute } from './registry.js';
import { healthRoute } from './health.js';
import { preflightRoute } from './preflight.js';

registerRoute(healthRoute);
registerRoute(preflightRoute);

export * from './registry.js';
export * from './health.js';
export * from './preflight.js';
