import { describe, expect, it } from 'vitest';
import { parseLauncherArgs, parseSimulatorArgs, simulatorArgs } from '../../src/config/args.js';

describe('parseSimulatorArgs', () => {
  it('reads the site and machine, with defaults for the rest', () => {
    expect(parseSimulatorArgs(['--site', 'HAM', '--machine', 'HAM-MILL5-1'], {})).toEqual({
      siteId: 'HAM',
      machineId: 'HAM-MILL5-1',
      apiUrl: 'http://localhost:4000',
      ingestToken: undefined,
    });
  });

  it('prefers --api over SIM_API_URL, and reads the token from INGEST_TOKEN', () => {
    const env = { SIM_API_URL: 'http://env:1', INGEST_TOKEN: 'secret' };

    expect(
      parseSimulatorArgs(['--site', 'HAM', '--machine', 'M', '--api', 'http://flag:2'], env),
    ).toMatchObject({ apiUrl: 'http://flag:2', ingestToken: 'secret' });
    expect(parseSimulatorArgs(['--site', 'HAM', '--machine', 'M'], env).apiUrl).toBe(
      'http://env:1',
    );
  });

  it('refuses a missing machine or an unknown option', () => {
    expect(() => parseSimulatorArgs(['--site', 'HAM'], {})).toThrow(/--machine/);
    expect(() => parseSimulatorArgs(['--site', 'HAM', '--machine', 'M', '--x', '1'], {})).toThrow();
  });
});

describe('parseLauncherArgs', () => {
  it('reads the API URL from --api, then SIM_API_URL, then the default', () => {
    const env = { SIM_API_URL: 'http://env:1' };

    expect(parseLauncherArgs(['--api', 'http://flag:2'], env)).toEqual({ apiUrl: 'http://flag:2' });
    expect(parseLauncherArgs([], env)).toEqual({ apiUrl: 'http://env:1' });
    expect(parseLauncherArgs([], {})).toEqual({ apiUrl: 'http://localhost:4000' });
  });

  it('refuses an unknown option', () => {
    expect(() => parseLauncherArgs(['--site', 'HAM'], {})).toThrow();
  });
});

describe('simulatorArgs', () => {
  it('starts a simulator for the machine, at the same API', () => {
    const args = simulatorArgs({ id: 'LON-MILL5-1', siteId: 'LON' }, 'http://localhost:8080');

    expect(parseSimulatorArgs(args, {})).toMatchObject({
      siteId: 'LON',
      machineId: 'LON-MILL5-1',
      apiUrl: 'http://localhost:8080',
    });
  });
});
