export {
  buildTtydExecArgs,
  buildDindTtydExecArgs,
  startSession,
  stopSession,
  getSession,
  listSessions,
  touchSession,
  addSessionSocket,
  removeSessionSocket,
  checkSessionContainerRunning,
  resolveSessionFreshIp,
  markSessionDeadAndScheduleTeardown,
  closeSandboxSessions,
  closeDindSessions,
  shutdownTerminal,
  type TerminalSession,
  type StartSessionOptions,
} from './session-manager.js';

export {
  TerminalError,
  EnvNotReadyError,
  TerminalBadRequestError,
  TerminalBusyError,
  TerminalNotFoundError,
  TerminalStartFailedError,
  TerminalTokenInvalidError,
  TerminalUnavailableError,
} from './errors.js';

export {
  rewriteFirstClientFrame,
  createFirstFrameTransformer,
  type FirstFrameResult,
  type FirstFrameTransformer,
  type FirstFrameTransformerOptions,
} from './first-frame.js';

export {
  handleUpgradeRequest,
  attachTerminalUpgradeHandler,
  type TerminalUpgradeOptions,
} from './upgrade-handler.js';
