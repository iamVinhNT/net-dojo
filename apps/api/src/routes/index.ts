import { registerRoute } from './registry.js';
import { healthRoute } from './health.js';

registerRoute(healthRoute);

export * from './registry.js';
export * from './health.js';
