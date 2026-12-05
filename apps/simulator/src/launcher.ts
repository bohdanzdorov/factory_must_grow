// Starts one simulator process per machine the backend lists, so the whole network runs from
// one terminal: npm run sim:all
//
// Each machine gets its own process, as a real controller would, so one failing doesn't stop
// the others. The machines come from GET /api/machines, so the launcher always matches the
// database and waits for the API to come up. Ctrl+C stops every simulator.
// Reads apps/simulator/.env (SIM_API_URL, INGEST_TOKEN); the simulators inherit it.
import 'dotenv/config';
import { spawn, type ChildProcess } from 'node:child_process';
import { extname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Machine } from '@factorymustgrow/shared';
import { pino } from 'pino';
import { LAUNCHER_USAGE, parseLauncherArgs, simulatorArgs } from './config/args.js';
import { createApiClient } from './transport/api-client.js';

const STARTUP_RETRY_MS = 2_000;
// After Ctrl+C, how long the simulators get to stop by themselves before the rest are killed.
// The terminal sends Ctrl+C to them as well, and each one sends its queued events first.
const STOP_GRACE_MS = 5_000;

let apiUrl: string;
try {
  ({ apiUrl } = parseLauncherArgs(process.argv.slice(2)));
} catch (err) {
  console.error(`${err instanceof Error ? err.message : String(err)}\n\n${LAUNCHER_USAGE}`);
  process.exit(2);
}

const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { launcher: 'sim:all' },
  ...(process.stdout.isTTY ? { transport: { target: 'pino-pretty' } } : {}),
});

// One simulator's entry point, next to this file: index.ts when run with tsx, index.js when
// built. The simulators run under the same Node flags as this process (tsx's loader, say).
const thisFile = fileURLToPath(import.meta.url);
const simulatorEntry = fileURLToPath(new URL(`./index${extname(thisFile)}`, import.meta.url));

const stopping = new AbortController();
const children = new Map<string, ChildProcess>();

process.once('SIGINT', () => {
  stop(false);
});
process.once('SIGTERM', () => {
  stop(true);
});

const machines = await listMachines();
if (machines && !stopping.signal.aborted) {
  if (machines.length === 0) {
    logger.error({ apiUrl }, 'The backend lists no machines; seed it first');
    process.exit(1);
  }
  logger.info({ apiUrl, machines: machines.length }, 'Starting one simulator per machine');
  const exits = machines.map(startSimulator);
  const codes = await Promise.all(exits);
  // Stopped with Ctrl+C: a clean exit. All of them stopping by themselves: a failure.
  process.exit(stoppedByUser() || codes.every((code) => code === 0) ? 0 : 1);
}

function stoppedByUser(): boolean {
  return stopping.signal.aborted;
}

// Waits for the backend to come up. Returns undefined if stopped while waiting.
async function listMachines(): Promise<Machine[] | undefined> {
  const api = createApiClient(apiUrl, process.env.INGEST_TOKEN || undefined);
  for (;;) {
    try {
      return await api.listMachines();
    } catch (err) {
      logger.warn(
        { apiUrl, err: err instanceof Error ? err.message : String(err) },
        'Backend not ready, retrying',
      );
    }
    try {
      await sleep(STARTUP_RETRY_MS, undefined, { signal: stopping.signal });
    } catch {
      return undefined;
    }
  }
}

// Starts the machine's simulator; resolves with its exit code once it stops.
//
// Besides the terminal, each simulator gets an IPC channel to this process. It carries no
// messages; it closes when the launcher dies, however that happens (killed, crashed), and the
// simulator then stops too (src/index.ts), instead of sending heartbeats with nobody to stop it.
function startSimulator(machine: Machine): Promise<number> {
  const child = spawn(
    process.execPath,
    [...process.execArgv, simulatorEntry, ...simulatorArgs(machine, apiUrl)],
    { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] },
  );
  children.set(machine.id, child);

  return new Promise((resolve) => {
    // Without a listener, an 'error' would crash the launcher, and with it the others. It
    // comes when the process couldn't be started (no pid, and no 'exit' follows), or when
    // signalling a running one fails (its 'exit' still comes).
    child.on('error', (err) => {
      if (child.pid === undefined) {
        children.delete(machine.id);
        logger.error({ machineId: machine.id, err: err.message }, 'Simulator failed to start');
        resolve(1);
      } else {
        logger.warn({ machineId: machine.id, err: err.message }, 'Could not signal the simulator');
      }
    });
    child.once('exit', (code, signal) => {
      children.delete(machine.id);
      if (!stopping.signal.aborted) {
        // The others keep running: one machine down is a scenario, not a reason to stop.
        logger.error({ machineId: machine.id, code, signal }, 'Simulator stopped by itself');
      }
      resolve(code ?? 1);
    });
  });
}

// Ctrl+C reaches every simulator from the terminal already, so after SIGINT they are given
// time to stop by themselves. A SIGTERM sent to the launcher alone is passed on to them.
function stop(passOn: boolean): void {
  stopping.abort();
  if (passOn) {
    for (const child of children.values()) child.kill('SIGTERM');
  }
  setTimeout(() => {
    for (const [machineId, child] of children) {
      logger.warn({ machineId }, 'Simulator did not stop in time; killing it');
      child.kill('SIGKILL');
    }
  }, STOP_GRACE_MS).unref();
}
