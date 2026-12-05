// POST /api/demo/reset: the seed's data and a clock started over, in the API's own process.
import { randomUUID } from 'node:crypto';
import {
  DemoResetResultSchema,
  ErrorResponseSchema,
  HeartbeatResponseSchema,
  type MachineEventRequest,
} from '@factorymustgrow/shared';
import { describe, expect, it } from 'vitest';
import { getClock } from '../src/config/clock.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { machines, orders } from '../src/seed/seed-data.js';
import { api } from './helpers/api.js';
import { useManualClock } from './helpers/clock.js';
import { createOrder } from './helpers/factories.js';

const DAY = 24 * 60 * 60 * 1000;
// Simulated time passes 60 times faster than the test runs, so "now" is checked loosely.
const CLOSE_TO_NOW_MS = 5 * 60_000;
const AUTH = `Bearer ${env.INGEST_TOKEN}`;

function reset() {
  return api().post('/api/demo/reset');
}

function expectCloseToNow(time: Date | string): void {
  expect(Math.abs(new Date(time).getTime() - Date.now())).toBeLessThan(CLOSE_TO_NOW_MS);
}

function sendEvent(machineId: string, event: Omit<MachineEventRequest, 'eventId'>) {
  return api()
    .post(`/api/machines/${machineId}/events`)
    .set('Authorization', AUTH)
    .send({ eventId: randomUUID(), ...event });
}

describe('POST /api/demo/reset', () => {
  it('replaces all data with the seed and starts the clock over at the real time', async () => {
    // A clock far ahead of real time, as after the API has run for a long while.
    useManualClock(new Date(Date.now() + 100 * DAY));
    const leftover = await createOrder();

    const res = await reset();

    expect(res.status).toBe(200);
    const { clock } = DemoResetResultSchema.parse(res.body);
    expect(clock.scale).toBe(env.CLOCK_SCALE);
    expectCloseToNow(clock.now);
    expectCloseToNow(getClock().now());
    expect(getClock().scale).toBe(env.CLOCK_SCALE);

    expect(await prisma.order.findUnique({ where: { id: leftover.id } })).toBeNull();
    expect(await prisma.order.count()).toBe(orders.length);
    const order = await prisma.order.findFirstOrThrow();
    expectCloseToNow(order.createdAt);
  });

  it('tells every machine to reset', async () => {
    await reset();

    const commands = await prisma.command.findMany();
    expect(commands.map((command) => command.machineId).sort()).toEqual(
      machines.map((machine) => machine.id).sort(),
    );
    expect(commands.every((c) => c.type === 'RESET' && c.status === 'PENDING')).toBe(true);
  });

  it('brings back a machine still running a job the reset deleted', async () => {
    await reset();
    const machineId = 'HAM-MILL5-1';

    // The simulator still runs its old job, so its heartbeat alone leaves the machine OFFLINE.
    const heartbeat = await api()
      .post(`/api/machines/${machineId}/heartbeat`)
      .set('Authorization', AUTH)
      .send({ state: 'RUNNING', jobId: randomUUID() });
    const { commands } = HeartbeatResponseSchema.parse(heartbeat.body);
    expect(commands.map((command) => command.type)).toEqual(['RESET']);

    // The simulator carries out the RESET: it stops the job, then confirms.
    await sendEvent(machineId, { seq: 1, type: 'JOB_CANCELLED', payload: { jobId: randomUUID() } });
    await sendEvent(machineId, { seq: 2, type: 'MACHINE_RESET', payload: {} });

    const machine = await prisma.machine.findUniqueOrThrow({ where: { id: machineId } });
    expect(machine.status).toBe('IDLE');
    const command = await prisma.command.findFirstOrThrow({ where: { machineId } });
    expect(command.status).toBe('ACKED');
  });

  it('turns away a second reset while one runs', async () => {
    const statuses = (await Promise.all([reset(), reset()])).map((res) => res.status);

    expect(statuses.sort()).toEqual([200, 409]);
  });

  it('is refused, changing nothing, when turned off', async () => {
    const order = await createOrder();
    const enabled = env.DEMO_RESET_ENABLED;
    env.DEMO_RESET_ENABLED = false;
    try {
      const res = await reset();

      expect(res.status).toBe(404);
      expect(ErrorResponseSchema.parse(res.body).error.message).toMatch(/turned off/);
      expect(await prisma.order.findUnique({ where: { id: order.id } })).not.toBeNull();
    } finally {
      env.DEMO_RESET_ENABLED = enabled;
    }
  });
});
