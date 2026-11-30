import { createApp } from './app.js';
import { DISPATCH_INTERVAL_MS, runDispatcher } from './background/dispatcher.js';
import { startLoop } from './background/loop.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { prisma } from './config/prisma.js';
import {
  requestBlockedOrderRetry,
  retryBlockedOrdersIfRequested,
} from './operations/blocked-orders.js';
import {
  HEARTBEAT_CHECK_INTERVAL_MS,
  markSilentMachinesOffline,
} from './background/heartbeat-monitor.js';

// How often the blocked-order retry checks whether a retry was asked for, in real ms.
const BLOCKED_ORDER_RETRY_INTERVAL_MS = 1_000;

const server = createApp().listen(env.PORT, (err) => {
  if (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  }

  logger.info({ port: env.PORT }, 'Server started');
});

// Marks machines OFFLINE when their heartbeats stop. The first check waits one full timeout,
// so running simulators have time to get a heartbeat through after a restart. A restart
// usually moves the simulated clock back, so last heartbeats from before it look like they
// are in the future; a machine that died before the restart then isn't marked OFFLINE until
// the clock catches up (see "Still open" in docs/design-decisions.md).
const heartbeatMonitor = startLoop(
  'heartbeat-monitor',
  async () => {
    await markSilentMachinesOffline();
  },
  {
    intervalMs: HEARTBEAT_CHECK_INTERVAL_MS,
    firstRunAfterMs: env.HEARTBEAT_TIMEOUT_SECONDS * 1000,
  },
);

// Reroutes BLOCKED orders shortly after a machine fails or comes back
// (operations/blocked-orders.ts). Asked for once at startup too: a request made just before a
// restart is kept only in memory, and orders left waiting must not stay waiting.
requestBlockedOrderRetry();
const blockedOrderRetry = startLoop(
  'blocked-order-retry',
  async () => {
    await retryBlockedOrdersIfRequested();
  },
  { intervalMs: BLOCKED_ORDER_RETRY_INTERVAL_MS },
);

// Expires proposals nobody approved in time, and queues START_JOB when an approved job's
// planned start arrives (background/dispatcher.ts).
const dispatcher = startLoop('dispatcher', runDispatcher, { intervalMs: DISPATCH_INTERVAL_MS });

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'Shutting down');

  server.close(() => {
    Promise.all([heartbeatMonitor.stop(), blockedOrderRetry.stop(), dispatcher.stop()])
      .then(() => prisma.$disconnect())
      .then(
        () => process.exit(0),
        (err: unknown) => {
          logger.error({ err }, 'Failed to shut down cleanly');
          process.exit(1);
        },
      );
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
