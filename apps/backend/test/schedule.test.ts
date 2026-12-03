// The schedule timeline's data: GET /api/schedule.
import { ErrorResponseSchema, ScheduleSchema, type JobStatus } from '@factorymustgrow/shared';
import { describe, expect, it } from 'vitest';
import { api } from './helpers/api.js';
import {
  createJob,
  createMachine,
  createOrder,
  createRoutingDecision,
  createSite,
} from './helpers/factories.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// The window every test asks for: 08:00 to 20:00 on one day.
const FROM = new Date('2030-01-01T08:00:00.000Z');
const TO = new Date('2030-01-01T20:00:00.000Z');

const at = (hours: number) => new Date(FROM.getTime() + hours * HOUR_MS);

async function getSchedule(from = FROM.toISOString(), to = TO.toISOString()) {
  const res = await api().get('/api/schedule').query({ from, to });
  expect(res.status).toBe(200);
  return ScheduleSchema.parse(res.body);
}

// The ids of one machine's jobs in the schedule.
async function jobIdsOn(machineId: string) {
  const schedule = await getSchedule();
  const machine = schedule.sites
    .flatMap((site) => site.machines)
    .find((candidate) => candidate.id === machineId);
  return machine?.jobs.map((job) => job.id);
}

describe('GET /api/schedule', () => {
  it('lists every site and machine in id order, with the window it was asked for', async () => {
    await createSite({ id: 'LON' });
    await createSite({ id: 'HAM' });
    await createMachine({ id: 'HAM-2', siteId: 'HAM' });
    await createMachine({ id: 'HAM-1', siteId: 'HAM' });
    await createMachine({ id: 'LON-1', siteId: 'LON' });

    const schedule = await getSchedule();

    expect(schedule.from).toBe(FROM.toISOString());
    expect(schedule.to).toBe(TO.toISOString());
    expect(
      schedule.sites.map((site) => [site.id, site.machines.map((machine) => machine.id)]),
    ).toEqual([
      ['HAM', ['HAM-1', 'HAM-2']],
      ['LON', ['LON-1']],
    ]);
    // A machine with nothing in the window still gets its row.
    expect(schedule.sites[0]?.machines[0]?.jobs).toEqual([]);
  });

  it('includes jobs that overlap the window, cut by either edge, by planned start', async () => {
    const machine = await createMachine({ id: 'HAM-1', siteId: (await createSite()).id });
    const inside = await createJob({
      machineId: machine.id,
      plannedStart: at(4),
      plannedEnd: at(6),
    });
    const acrossStart = await createJob({
      machineId: machine.id,
      plannedStart: at(-2),
      plannedEnd: at(1),
    });
    const acrossEnd = await createJob({
      machineId: machine.id,
      plannedStart: at(11),
      plannedEnd: at(14),
    });

    expect(await jobIdsOn('HAM-1')).toEqual([acrossStart.id, inside.id, acrossEnd.id]);
  });

  it('leaves out jobs entirely before or after the window, including ones touching an edge', async () => {
    const machine = await createMachine({ id: 'HAM-1', siteId: (await createSite()).id });
    await createJob({ machineId: machine.id, plannedStart: at(-5), plannedEnd: at(-3) });
    // Ends exactly when the window starts, and starts exactly when it ends: nothing to draw.
    await createJob({ machineId: machine.id, plannedStart: at(-1), plannedEnd: at(0) });
    await createJob({ machineId: machine.id, plannedStart: at(12), plannedEnd: at(13) });
    await createJob({ machineId: machine.id, plannedStart: at(20), plannedEnd: at(22) });

    expect(await jobIdsOn('HAM-1')).toEqual([]);
  });

  it('includes a job still running after its planned end, before the window', async () => {
    const machine = await createMachine({ id: 'HAM-1', siteId: (await createSite()).id });
    // Started late, so it is still running although its planned slot ended before 08:00.
    const lateRunning = await createJob({
      machineId: machine.id,
      status: 'RUNNING',
      plannedStart: at(-3),
      plannedEnd: at(-1),
    });
    // Finished and planned jobs from before the window stay out.
    await createJob({
      machineId: machine.id,
      status: 'COMPLETE',
      plannedStart: at(-5),
      plannedEnd: at(-3),
    });
    await createJob({ machineId: machine.id, plannedStart: at(-1), plannedEnd: at(0) });
    const inside = await createJob({
      machineId: machine.id,
      plannedStart: at(2),
      plannedEnd: at(3),
    });

    expect(await jobIdsOn('HAM-1')).toEqual([lateRunning.id, inside.id]);
  });

  it('keeps finished and released jobs as history, and leaves out cancelled ones', async () => {
    const machine = await createMachine({ id: 'HAM-1', siteId: (await createSite()).id });
    const statuses: JobStatus[] = ['COMPLETE', 'RELEASED', 'RUNNING', 'PLANNED', 'CANCELLED'];
    const jobs = [];
    for (const [index, status] of statuses.entries()) {
      jobs.push(
        await createJob({
          machineId: machine.id,
          status,
          plannedStart: at(index * 2),
          plannedEnd: at(index * 2 + 1),
        }),
      );
    }

    const shown = await jobIdsOn('HAM-1');

    expect(shown).toEqual(jobs.filter((job) => job.status !== 'CANCELLED').map((job) => job.id));
  });

  it("includes each job's decision and order, such as a proposal waiting for approval", async () => {
    const machine = await createMachine({ id: 'HAM-1', siteId: (await createSite()).id });
    const order = await createOrder({
      partName: 'Bracket',
      quantity: 40,
      status: 'REROUTE_PENDING',
    });
    const decision = await createRoutingDecision({
      orderId: order.id,
      chosenMachineId: machine.id,
      kind: 'REROUTE',
      status: 'PROPOSED',
    });
    const job = await createJob({
      machineId: machine.id,
      routingDecisionId: decision.id,
      plannedStart: at(2),
      plannedEnd: at(5),
    });

    const schedule = await getSchedule();

    expect(schedule.sites[0]?.machines[0]?.jobs).toEqual([
      {
        id: job.id,
        status: 'PLANNED',
        plannedStart: at(2).toISOString(),
        plannedEnd: at(5).toISOString(),
        decision: { id: decision.id, kind: 'REROUTE', status: 'PROPOSED' },
        order: { id: order.id, partName: 'Bracket', quantity: 40, status: 'REROUTE_PENDING' },
      },
    ]);
  });

  it('accepts a window of exactly 14 days', async () => {
    await createMachine({ siteId: (await createSite()).id });

    const to = new Date(FROM.getTime() + 14 * DAY_MS).toISOString();

    expect((await getSchedule(FROM.toISOString(), to)).to).toBe(to);
  });

  it.each([
    ['from is missing', { to: TO.toISOString() }, 'from'],
    ['to is missing', { from: FROM.toISOString() }, 'to'],
    ['from is not a timestamp', { from: 'yesterday', to: TO.toISOString() }, 'from'],
    ['to is before from', { from: TO.toISOString(), to: FROM.toISOString() }, 'to'],
    ['to equals from', { from: FROM.toISOString(), to: FROM.toISOString() }, 'to'],
    [
      'the window is longer than 14 days',
      { from: FROM.toISOString(), to: new Date(FROM.getTime() + 14 * DAY_MS + 1).toISOString() },
      'to',
    ],
  ])('returns 400 when %s', async (_case, query, path) => {
    const res = await api().get('/api/schedule').query(query);

    expect(res.status).toBe(400);
    const issues = ErrorResponseSchema.parse(res.body).error.issues ?? [];
    expect(issues.map((issue) => issue.path)).toContain(path);
  });
});
