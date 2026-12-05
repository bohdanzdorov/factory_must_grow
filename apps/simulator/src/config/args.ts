import { parseArgs } from 'node:util';
import type { Machine } from '@factorymustgrow/shared';

const DEFAULT_API_URL = 'http://localhost:4000';

export interface SimulatorArgs {
  siteId: string;
  machineId: string;
  apiUrl: string;
  ingestToken: string | undefined;
}

export const USAGE =
  'Usage: npm run sim -- --site <siteId> --machine <machineId> [--api <url>]\n' +
  'Example: npm run sim -- --site HAM --machine HAM-MILL5-1\n' +
  'Environment: SIM_API_URL (default http://localhost:4000), INGEST_TOKEN';

// Throws with a readable message when an argument is missing or unknown.
export function parseSimulatorArgs(
  argv: string[],
  environment: NodeJS.ProcessEnv = process.env,
): SimulatorArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      site: { type: 'string' },
      machine: { type: 'string' },
      api: { type: 'string' },
    },
    strict: true,
  });

  if (!values.site || !values.machine) {
    throw new Error('Both --site and --machine are required.');
  }

  return {
    siteId: values.site,
    machineId: values.machine,
    apiUrl: values.api ?? environment.SIM_API_URL ?? DEFAULT_API_URL,
    ingestToken: environment.INGEST_TOKEN || undefined,
  };
}

export interface LauncherArgs {
  apiUrl: string;
}

export const LAUNCHER_USAGE =
  'Usage: npm run sim:all [-- --api <url>]\n' +
  'Starts one simulator per machine the backend lists.\n' +
  'Environment: SIM_API_URL (default http://localhost:4000), INGEST_TOKEN';

// The launcher's arguments (src/launcher.ts). Throws with a readable message when an argument
// is unknown.
export function parseLauncherArgs(
  argv: string[],
  environment: NodeJS.ProcessEnv = process.env,
): LauncherArgs {
  const { values } = parseArgs({ args: argv, options: { api: { type: 'string' } }, strict: true });

  return { apiUrl: values.api ?? environment.SIM_API_URL ?? DEFAULT_API_URL };
}

// The arguments the launcher starts one machine's simulator with; parseSimulatorArgs reads
// them back.
export function simulatorArgs(machine: Pick<Machine, 'id' | 'siteId'>, apiUrl: string): string[] {
  return ['--site', machine.siteId, '--machine', machine.id, '--api', apiUrl];
}
