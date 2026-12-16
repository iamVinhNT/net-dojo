export {
  buildServer,
  resolvePort,
  type ServerOptions,
  DEFAULT_PORT,
  ALLOWED_HOST,
} from './server.js';

export {
  GUARD_ERROR_CODES,
  API_ERROR_CODES,
  type GuardErrorCode,
  type ApiErrorCode,
  createApiError,
} from './errors.js';

export {
  isAllowedHost,
  isAllowedOrigin,
  isAllowedSecFetchSite,
  isAllowedContentType,
  requestHasBody,
  scrubUrl,
  resolveAllowDevOrigins,
  verifyUpgradeGuards,
  type UpgradeGuardOptions,
  type UpgradeGuardResult,
  ALLOWED_DEV_ORIGINS,
  VITE_DEV_ORIGINS,
} from './guards.js';

export {
  registerRoute,
  listRoutes,
  getRegisteredRoutes,
  type RouteDefinition,
  type RouteEntry,
  type RouteSchemas,
  type HttpMethod,
} from '../routes/index.js';
