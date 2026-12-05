// The loops the API runs beside its requests, started by index.ts. The demo reset pauses them
// while it replaces the data (services/demo.service.ts).
import { env } from '../config/env.js';
import {
  requestBlockedOrderRetry,
  retryBlockedOrdersIfRequested,
} from '../operations/blocked-orders.js';
import { DISPATCH_INTERVAL_MS, runDispatcher } from './dispatcher.js';
import { HEARTBEAT_CHECK_INTERVAL_MS, markSilentMachinesOffline } from './heartbeat-monitor.js';
import { startLoop, type BackgroundLoop } from './loop.js';

// How often the blocked-order retry checks whether a retry was asked for, in real ms.
const BLOCKED_ORDER_RETRY_INTERVAL_MS = 1_000;

// The running loops, or null when they are stopped.
let loops: BackgroundLoop[] | null = null;

export function startBackgroundTasks(): void {
  if (loops) return;

  loops = [
    // Marks machines OFFLINE when their heartbeats stop. The first check waits one full
    // timeout, so running simulators have time to get a heartbeat through after a start or a
    // demo reset: a heartbeat from before counts as silent, whether it looks old or (because
    // the clock moved back) in the future.
    startLoop(
      'heartbeat-monitor',
      async () => {
        await markSilentMachinesOffline();
      },
      {
        intervalMs: HEARTBEAT_CHECK_INTERVAL_MS,
        firstRunAfterMs: env.HEARTBEAT_TIMEOUT_SECONDS * 1000,
      },
    ),

    // Reroutes BLOCKED orders shortly after a machine fails or comes back
    // (operations/blocked-orders.ts).
    startLoop(
      'blocked-order-retry',
      async () => {
        await retryBlockedOrdersIfRequested();
      },
      { intervalMs: BLOCKED_ORDER_RETRY_INTERVAL_MS },
    ),

    // Expires proposals nobody approved in time, and queues START_JOB when an approved job's
    // planned start arrives (background/dispatcher.ts).
    startLoop('dispatcher', runDispatcher, { intervalMs: DISPATCH_INTERVAL_MS }),
  ];

  // Asked for once at the start too: a request made just before a restart is kept only in
  // memory, and orders left waiting must not stay waiting.
  requestBlockedOrderRetry();
}

// Stops the loops and waits for any run in progress to finish.
export async function stopBackgroundTasks(): Promise<void> {
  const running = loops;
  loops = null;
  if (running) await Promise.all(running.map((loop) => loop.stop()));
}

// Runs `work` with the loops stopped, so none of them reads or changes data halfway through
// it, then starts them again if they were running. In tests they never run, so this only
// runs `work`.
export async function withBackgroundTasksPaused<T>(work: () => Promise<T>): Promise<T> {
  const wasRunning = loops !== null;
  await stopBackgroundTasks();
  try {
    return await work();
  } finally {
    if (wasRunning) startBackgroundTasks();
  }
}
