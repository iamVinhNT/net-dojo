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
import {
  deleteEnvRoute,
  getEnvRoute,
  getKindNodeViewRoute,
  getKindNodesRoute,
  postK8sEnvRoute,
} from './env.js';
import { getJobRoute, getJobEventsRoute } from './jobs.js';
import { getTopologyRoute } from './topology.js';
import { getMocksRoute } from './mocks.js';
import {
  getExamSessionRoute,
  getExamResultsRoute,
  postExamStartRoute,
  postExamSwitchRoute,
  postExamCheckRoute,
  postExamSubmitRoute,
  postExamAbandonRoute,
} from './exam.js';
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
registerRoute(postK8sEnvRoute);
registerRoute(deleteEnvRoute);
registerRoute(getKindNodesRoute);
registerRoute(getKindNodeViewRoute);
registerRoute(getJobRoute);
registerRoute(getJobEventsRoute);
registerRoute(getTopologyRoute);
registerRoute(getMocksRoute);
registerRoute(getExamSessionRoute);
registerRoute(getExamResultsRoute);
registerRoute(postExamStartRoute);
registerRoute(postExamSwitchRoute);
registerRoute(postExamCheckRoute);
registerRoute(postExamSubmitRoute);
registerRoute(postExamAbandonRoute);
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
export * from './jobs.js';
export * from './topology.js';
export * from './mocks.js';
export * from './exam.js';
export * from './terminal.js';
