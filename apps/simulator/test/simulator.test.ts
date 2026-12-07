import type {
  HeartbeatRequest,
  MachineCommand,
  MachineEventRequest,
} from '@factorymustgrow/shared';
import { pino, type Logger } from 'pino';
import { describe, expect, it } from 'vitest';
import { ApiError, type BackendApi } from '../src/transport/api-client.js';
import { BackendClock } from '../src/domain/clock.js';
import { Outbox } from '../src/transport/outbox.js';
import { Simulator, TICK_MS } from '../src/simulator.js';
import { cancelJob, fail, fakeRealTime, reset, silentLogger, startJob, T0 } from './helpers.js';

const SCALE = 60;

const HOUR = 60 * 60 * 1000;

// The backend's simulated time: starts at T0 when the test's real time does, then runs at 60x,
// moved by `offsetMs` when the test makes it start over.
function backendNow(realNow: number, offsetMs = 0): string {
  return new Date(T0 + (realNow - T0) * SCALE + offsetMs).toISOString();
}

type RealTime = ReturnType<typeof fakeRealTime>;

// A backend that hands out commands until the test confirms them, like the real one will.
function fakeBackend(time: RealTime) {
  const realNow = time.now;
  const heartbeats: HeartbeatRequest[] = [];
  // The real time each heartbeat arrived.
  const heartbeatTimes: number[] = [];
  const events: MachineEventRequest[] = [];
  let pending: MachineCommand[] = [];
  let down = false;
  let refuseToken = false;
  let clockOffsetMs = 0;
  let eventDelayMs = 0;

  const api: BackendApi = {
    getClock: () => Promise.resolve({ now: backendNow(realNow(), clockOffsetMs), scale: SCALE }),
    listMachines: () => Promise.reject(new Error('not used')),
    getMachine: () => Promise.reject(new Error('not used')),
    heartbeat: (_id, body) => {
      if (down) return Promise.reject(new Error('ECONNREFUSED'));
      if (refuseToken) {
        return Promise.reject(new ApiError(401, 'Missing or invalid ingest token'));
      }
      heartbeats.push(body);
      heartbeatTimes.push(realNow());
      return Promise.resolve({
        commands: pending,
        clock: { now: backendNow(realNow(), clockOffsetMs), scale: SCALE },
      });
    },
    sendEvent: (_id, body) => {
      if (down) return Promise.reject(new Error('ECONNREFUSED'));
      events.push(body);
      time.advance(eventDelayMs);
      return Promise.resolve();
    },
  };

  return {
    api,
    heartbeats,
    heartbeatTimes,
    events,
    // Moves the backend's clock, as a restart or a demo reset does.
    moveClock: (ms: number) => {
      clockOffsetMs += ms;
    },
    eventTypes: () => events.map((e) => e.type),
    setDown: (value: boolean) => {
      down = value;
    },
    // Answers heartbeats with 401, as when the two INGEST_TOKEN values differ.
    setRefuseToken: (value: boolean) => {
      refuseToken = value;
    },
    // Makes every event take this much real time to deliver.
    setEventDelay: (ms: number) => {
      eventDelayMs = ms;
    },
    queue: (...commands: MachineCommand[]) => {
      pending = [...pending, ...commands];
    },
    confirm: (commandId: string) => {
      pending = pending.filter((c) => c.id !== commandId);
    },
  };
}

function setup({ logger = silentLogger }: { logger?: Logger } = {}) {
  const time = fakeRealTime();
  const backend = fakeBackend(time);
  const clock = BackendClock.fromState({ now: backendNow(time.now()), scale: SCALE }, time.now);
  const outbox = new Outbox({
    send: (event) => backend.api.sendEvent('HAM-MILL5-1', event),
    logger: silentLogger,
    realNow: time.now,
  });
  const simulator = new Simulator({
    machineId: 'HAM-MILL5-1',
    api: backend.api,
    clock,
    outbox,
    logger,
    realNow: time.now,
  });
  return { time, backend, simulator };
}

// Ticks like the run loop in index.ts: once a second, or at once after a slow tick.
async function run(time: RealTime, simulator: Simulator, ticks: number): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    const started = time.now();
    await simulator.tick();
    time.advance(Math.max(0, TICK_MS - (time.now() - started)));
  }
}

// A logger that keeps what it writes, to check what the operator would see.
function recordingLogger() {
  const lines: { level: number; msg: string }[] = [];
  const logger = pino(
    { level: 'info' },
    {
      write: (line: string) => {
        lines.push(JSON.parse(line) as { level: number; msg: string });
      },
    },
  );
  return { logger, lines };
}

const PINO_ERROR = 50;

describe('Simulator', () => {
  it('reports IDLE with no job in its heartbeat', async () => {
    const { backend, simulator } = setup();

    await simulator.tick();

    expect(backend.heartbeats).toEqual([{ state: 'IDLE', jobId: null }]);
  });

  it('runs a job from its command to its completion at the clock scale', async () => {
    const { time, backend, simulator } = setup();
    backend.queue(startJob('c1', 'job-1', 30));

    await simulator.tick();
    expect(simulator.state.status).toBe('RUNNING');
    // Its event goes at the start of the next tick, before that tick's heartbeat.
    expect(backend.eventTypes()).toEqual([]);

    // Not confirmed yet, so the backend sends it again; the job must not start twice.
    time.advance(TICK_MS);
    await simulator.tick();
    expect(backend.heartbeats.at(-1)).toEqual({ state: 'RUNNING', jobId: 'job-1' });
    expect(backend.eventTypes()).toEqual(['JOB_STARTED']);
    backend.confirm('c1');

    // 30 simulated minutes at 60x: 30 real seconds after the start.
    time.advance(30_000 - TICK_MS - 1);
    await simulator.tick();
    expect(simulator.state.status).toBe('RUNNING');

    time.advance(1);
    await simulator.tick();
    expect(simulator.state.status).toBe('IDLE');
    expect(backend.eventTypes()).toEqual(['JOB_STARTED', 'JOB_COMPLETED']);
  });

  it('sends JOB_COMPLETED before the heartbeat that reports IDLE', async () => {
    const { time, backend, simulator } = setup();
    const order: string[] = [];
    const { heartbeat, sendEvent } = backend.api;
    backend.api.heartbeat = (id, body) => {
      order.push(`heartbeat ${body.state}`);
      return heartbeat(id, body);
    };
    backend.api.sendEvent = (id, body) => {
      order.push(body.type);
      return sendEvent(id, body);
    };

    backend.queue(startJob('c1', 'job-1', 1));
    await simulator.tick();
    backend.confirm('c1');
    time.advance(1_000);
    await simulator.tick();

    expect(order).toEqual(['heartbeat IDLE', 'JOB_STARTED', 'JOB_COMPLETED', 'heartbeat IDLE']);
  });

  it('starts a job that arrived while the machine was busy once it is IDLE', async () => {
    const { time, backend, simulator } = setup();
    backend.queue(fail('c1'));
    await simulator.tick();
    backend.confirm('c1');

    backend.queue(startJob('c2', 'job-2', 30));
    time.advance(TICK_MS);
    await simulator.tick();
    expect(simulator.state.status).toBe('ERROR');

    backend.queue(reset('c3'));
    time.advance(TICK_MS);
    await simulator.tick();
    // RESET came after START_JOB in that response, so the job starts on the next heartbeat.
    time.advance(TICK_MS);
    await simulator.tick();
    // And its JOB_STARTED goes on the tick after.
    time.advance(TICK_MS);
    await simulator.tick();

    expect(simulator.state).toMatchObject({ status: 'RUNNING', jobId: 'job-2' });
    expect(backend.eventTypes()).toEqual(['MACHINE_FAILURE', 'MACHINE_RESET', 'JOB_STARTED']);
  });

  it('confirms CANCEL_JOB with JOB_CANCELLED', async () => {
    const { time, backend, simulator } = setup();
    backend.queue(startJob('c1', 'job-1', 30), cancelJob('c2', 'job-1'));

    await simulator.tick();
    time.advance(TICK_MS);
    await simulator.tick();

    expect(simulator.state.status).toBe('IDLE');
    expect(backend.eventTypes()).toEqual(['JOB_STARTED', 'JOB_CANCELLED']);
  });

  it('keeps running through a backend outage and delivers its events afterwards', async () => {
    const { time, backend, simulator } = setup();
    backend.queue(startJob('c1', 'job-1', 5));
    await simulator.tick();
    backend.confirm('c1');
    time.advance(TICK_MS);
    await simulator.tick();

    // 5 simulated minutes at 60x: the job finishes while the backend is down.
    backend.setDown(true);
    for (let i = 0; i < 6; i++) {
      time.advance(TICK_MS);
      await simulator.tick();
    }
    expect(simulator.state.status).toBe('IDLE');
    expect(backend.eventTypes()).toEqual(['JOB_STARTED']);

    backend.setDown(false);
    time.advance(10_000);
    await simulator.tick();

    expect(backend.eventTypes()).toEqual(['JOB_STARTED', 'JOB_COMPLETED']);
    expect(backend.events[1]?.seq).toBe((backend.events[0]?.seq ?? 0) + 1);
  });

  it("follows the backend's clock from every heartbeat answer", async () => {
    const { time, backend, simulator } = setup();
    await simulator.tick();

    // The backend's clock starts over 10 hours earlier, and a job arrives with the next
    // heartbeat. Timed against the old clock, it would run 10 simulated hours too long.
    backend.moveClock(-10 * HOUR);
    backend.queue(startJob('c1', 'job-1', 30));
    time.advance(TICK_MS);
    await simulator.tick();
    backend.confirm('c1');

    // 30 simulated minutes at 60x: 30 real seconds after the start.
    time.advance(30_000);
    await simulator.tick();

    expect(simulator.state.status).toBe('IDLE');
    expect(backend.eventTypes()).toEqual(['JOB_STARTED', 'JOB_COMPLETED']);
  });

  it("keeps a running job's remaining time when the backend's clock jumps back", async () => {
    const { time, backend, simulator } = setup();
    await simulator.tick();
    backend.queue(startJob('c1', 'job-1', 30));
    time.advance(TICK_MS);
    await simulator.tick();
    backend.confirm('c1');

    // 10 real seconds in, 20 simulated minutes are left when the backend restarts and its
    // clock starts over 10 hours earlier.
    time.advance(10_000);
    backend.moveClock(-10 * HOUR);
    await simulator.tick();

    // Still 20 simulated minutes, so 20 real seconds, not 10 hours more.
    time.advance(20_000 - 1);
    await simulator.tick();
    expect(simulator.state.status).toBe('RUNNING');

    time.advance(1);
    await simulator.tick();
    expect(simulator.state.status).toBe('IDLE');
    expect(backend.eventTypes()).toEqual(['JOB_STARTED', 'JOB_COMPLETED']);
  });

  it('keeps heartbeats well within the 10-second timeout while events are slow', async () => {
    const { time, backend, simulator } = setup();
    // Four commands in one answer make four events, each taking 4.9 real seconds to deliver,
    // just under the request timeout. Sent all before the next heartbeat, they would hold it
    // back almost 20 seconds; one after a heartbeat and one before the next, almost 10.
    backend.setEventDelay(4_900);
    backend.queue(startJob('c1', 'job-1', 30), cancelJob('c2', 'job-1'), fail('c3'), reset('c4'));
    await run(time, simulator, 1);
    for (const id of ['c1', 'c2', 'c3', 'c4']) backend.confirm(id);

    await run(time, simulator, 10);

    expect(backend.eventTypes()).toEqual([
      'JOB_STARTED',
      'JOB_CANCELLED',
      'MACHINE_FAILURE',
      'MACHINE_RESET',
    ]);
    const gaps = backend.heartbeatTimes
      .slice(1)
      .map((t, i) => t - (backend.heartbeatTimes[i] ?? t));
    expect(Math.max(...gaps)).toBeLessThan(7_000);
  });

  it('says once, as an error, that the backend refused INGEST_TOKEN', async () => {
    const { logger, lines } = recordingLogger();
    const { time, backend, simulator } = setup({ logger });
    backend.setRefuseToken(true);

    await run(time, simulator, 3);

    const errors = lines.filter((line) => line.level >= PINO_ERROR);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.msg).toContain('INGEST_TOKEN');

    backend.setRefuseToken(false);
    await run(time, simulator, 1);
    expect(lines.at(-1)?.msg).toBe('Heartbeat delivered again');
  });
});
