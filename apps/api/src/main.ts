import { ExamEngine, setExamEngine } from './exam/index.js';
import { buildServer, ALLOWED_HOST, resolvePort } from './server/index.js';

const port = resolvePort(process.env.NET_DOJO_API_PORT);

if (process.env.NET_DOJO_API_HOST && process.env.NET_DOJO_API_HOST !== ALLOWED_HOST) {
  throw new Error(`API server can only bind to ${ALLOWED_HOST}`);
}

const server = buildServer({ port });

// A session still active in .data/exam-session.json takes the sandbox back and re-arms its deadline.
const examEngine = new ExamEngine({ logger: server.log });
setExamEngine(examEngine);
examEngine.resume();

let shuttingDown = false;

async function onSignal(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  server.log.info(`Received ${signal}, shutting down API server...`);
  try {
    server.server.closeAllConnections?.();
    await server.close();
    process.exit(0);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

process.on('SIGINT', () => void onSignal('SIGINT'));
process.on('SIGTERM', () => void onSignal('SIGTERM'));

try {
  const address = await server.listen({ host: ALLOWED_HOST, port });
  server.log.info(`Net Dojo API listening on ${address}`);
} catch (err) {
  server.log.error(err);
  process.exit(1);
}
