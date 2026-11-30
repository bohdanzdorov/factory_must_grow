// Job events (operations/job-events.ts): JOB_STARTED, JOB_COMPLETED and JOB_CANCELLED moving
// the job, its order and the machine on. Every test also checks the whole database
// (helpers/consistency.ts), not just the statuses it looks at.
import { randomUUID } from 'node:crypto';
import {
  HeartbeatResponseSchema,
  OrderDecisionResultSchema,
  type MachineEventRequest,
  type ReportedMachineState,
} from '@factorymustgrow/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { startDueJobs } from '../src/background/dispatcher.js';
import { markSilentMachinesOffline } from '../src/background/heartbeat-monitor.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { retryBlockedOrdersIfRequested } from '../src/operations/blocked-orders.js';
import { LOST_JOB_GRACE_REAL_MS } from '../src/operations/job-events.js';
import { api } from './helpers/api.js';
import { useManualClock } from './helpers/clock.js';
import { findInconsistencies } from './helpers/consistency.js';
import {
  createJob,
  createMachine,
  createOrder,
  createShippingLeadTime,
  createSite,
} from './helpers/factories.js';

const HOUR = 60 * 60_000;

let clock: ReturnType<typeof useManualClock>;
let seq = 1;

// HAM-1 ships faster, so routing prefers it; LON-1 is the backup for reroutes.
beforeEach(async () => {
  clock = useManualClock(new Date('2030-01-01T08:00:00.000Z'), 60);
  await createSite({ id: 'HAM' });
  await createSite({ id: 'LON' });
  await createMachine({ id: 'HAM-1', siteId: 'HAM' });
  await createMachine({ id: 'LON-1', siteId: 'LON' });
  await createShippingLeadTime({ siteId: 'HAM', destination: 'DE', days: 1 });
  await createShippingLeadTime({ siteId: 'LON', destination: 'DE', days: 2 });
  await retryBlockedOrdersIfRequested();
});

async function route(orderId: string) {
  const res = await api().post(`/api/orders/${orderId}/route`);
  expect(res.status).toBe(201);
  return OrderDecisionResultSchema.parse(res.body).decision;
}

async function approve(decisionId: string) {
  expect((await api().post(`/api/decisions/${decisionId}/approve`)).status).toBe(200);
}

// Moves the clock to the job's planned start (if it isn't there yet) and dispatches.
async function dispatch(job: { plannedStart: string }) {
  const start = Date.parse(job.plannedStart);
  if (start > clock.now().getTime()) clock.set(new Date(start));
  await startDueJobs();
}

async function heartbeat(machineId: string, state: ReportedMachineState, jobId: string | null) {
  const res = await api()
    .post(`/api/machines/${machineId}/heartbeat`)
    .set('Authorization', `Bearer ${env.INGEST_TOKEN}`)
    .send({ state, jobId });
  expect(res.status).toBe(200);
  return HeartbeatResponseSchema.parse(res.body).commands;
}

async function sendEvent(machineId: string, type: MachineEventRequest['type'], jobId: string) {
  const body: MachineEventRequest = { eventId: randomUUID(), seq: seq++, type, payload: { jobId } };
  const res = await api()
    .post(`/api/machines/${machineId}/events`)
    .set('Authorization', `Bearer ${env.INGEST_TOKEN}`)
    .send(body);
  expect(res.status).toBe(200);
  // What the background loop does a moment later in the running app.
  await retryBlockedOrdersIfRequested();
}

// An approved order on HAM-1, its START_JOB handed to the machine.
async function dispatchedOnHamburg() {
  const order = await createOrder();
  const decision = await route(order.id);
  await approve(decision.id);
  const job = decision.jobs[0];
  if (!job) throw new Error('The proposal booked no job');
  await dispatch(job);
  await heartbeat('HAM-1', 'IDLE', null);
  return { order, decision, job };
}

// The same, and the machine has said it started.
async function runningOnHamburg() {
  const dispatched = await dispatchedOnHamburg();
  await sendEvent('HAM-1', 'JOB_STARTED', dispatched.job.id);
  return dispatched;
}

// HAM-1 stops sending heartbeats and is marked OFFLINE; its order waits to be rerouted.
async function hamburgGoesSilent() {
  await prisma.machine.update({
    where: { id: 'HAM-1' },
    data: { lastHeartbeatAt: new Date(clock.now().getTime() - HOUR) },
  });
  expect(await markSilentMachinesOffline()).toEqual(['HAM-1']);
  await retryBlockedOrdersIfRequested();
}

async function statusesOf(jobId: string) {
  const job = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    include: { machine: true, routingDecision: { include: { order: true } } },
  });
  return { job: job.status, order: job.routingDecision.order.status, machine: job.machine.status };
}

const commandsFor = (jobId: string) =>
  prisma.command.findMany({
    where: { payload: { path: ['jobId'], equals: jobId } },
    orderBy: { createdAt: 'asc' },
    select: { type: true, status: true },
  });

async function expectConsistent() {
  expect(await findInconsistencies()).toEqual([]);
}

describe('JOB_STARTED', () => {
  it('puts the job, its order and the machine into production', async () => {
    const { job } = await runningOnHamburg();

    expect(await statusesOf(job.id)).toEqual({
      job: 'RUNNING',
      order: 'IN_PRODUCTION',
      machine: 'RUNNING',
    });
    expect(await commandsFor(job.id)).toEqual([{ type: 'START_JOB', status: 'ACKED' }]);
    await expectConsistent();
  });

  it('for a job moved elsewhere, queues exactly one CANCEL_JOB', async () => {
    const { job } = await dispatchedOnHamburg();
    await hamburgGoesSilent();
    // Failure handling queued one, since the START_JOB was handed out. Without it, the event
    // queues its own; sent twice, it still queues only one.
    await prisma.command.deleteMany({ where: { type: 'CANCEL_JOB' } });

    await sendEvent('HAM-1', 'JOB_STARTED', job.id);
    await sendEvent('HAM-1', 'JOB_STARTED', job.id);

    expect((await statusesOf(job.id)).job).toBe('RELEASED');
    expect((await commandsFor(job.id)).filter((c) => c.type === 'CANCEL_JOB')).toEqual([
      { type: 'CANCEL_JOB', status: 'PENDING' },
    ]);
    await expectConsistent();
  });

  it('changes nothing for a job the machine does not have', async () => {
    const { job } = await dispatchedOnHamburg();

    await sendEvent('LON-1', 'JOB_STARTED', job.id);

    expect(await statusesOf(job.id)).toEqual({
      job: 'PLANNED',
      order: 'APPROVED',
      machine: 'IDLE',
    });
    expect((await prisma.machine.findUniqueOrThrow({ where: { id: 'LON-1' } })).status).toBe(
      'IDLE',
    );
  });
});

describe('JOB_COMPLETED', () => {
  it('completes the job and its order, and frees the machine', async () => {
    const { job } = await runningOnHamburg();

    await sendEvent('HAM-1', 'JOB_COMPLETED', job.id);

    expect(await statusesOf(job.id)).toEqual({
      job: 'COMPLETE',
      order: 'COMPLETE',
      machine: 'IDLE',
    });
    await expectConsistent();
  });

  it('counts a job whose JOB_STARTED never took effect as started, then completed', async () => {
    const { job } = await dispatchedOnHamburg();

    await sendEvent('HAM-1', 'JOB_COMPLETED', job.id);

    expect(await statusesOf(job.id)).toEqual({
      job: 'COMPLETE',
      order: 'COMPLETE',
      machine: 'IDLE',
    });
    // Its START_JOB is confirmed too, so it isn't resent forever.
    expect(await commandsFor(job.id)).toEqual([{ type: 'START_JOB', status: 'ACKED' }]);
    await expectConsistent();
  });

  it('a late completion, after the work was moved, changes nothing', async () => {
    const { order, job } = await runningOnHamburg();
    await hamburgGoesSilent();
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'REROUTE_PENDING',
    );

    await sendEvent('HAM-1', 'JOB_COMPLETED', job.id);

    expect(await statusesOf(job.id)).toEqual({
      job: 'RELEASED',
      order: 'REROUTE_PENDING',
      machine: 'OFFLINE',
    });
    await expectConsistent();
  });

  it("starts the machine's next job only once the previous one is done", async () => {
    const first = await runningOnHamburg();
    const second = await route((await createOrder()).id);
    await approve(second.id);
    const secondJob = second.jobs[0];
    if (!secondJob) throw new Error('The proposal booked no job');

    // The next job is due, but HAM-1 is still RUNNING the first.
    clock.set(new Date(Date.parse(secondJob.plannedEnd)));
    expect(await startDueJobs()).toEqual([]);

    await sendEvent('HAM-1', 'JOB_COMPLETED', first.job.id);
    expect(await startDueJobs()).toEqual([secondJob.id]);
    await expectConsistent();
  });
});

describe('JOB_CANCELLED', () => {
  it('for a job that was still running, frees it and reroutes the order', async () => {
    const { order, job } = await runningOnHamburg();

    // A reset during the job, say. The retry in sendEvent then reroutes the order.
    await sendEvent('HAM-1', 'JOB_CANCELLED', job.id);

    expect((await statusesOf(job.id)).job).toBe('RELEASED');
    expect((await prisma.machine.findUniqueOrThrow({ where: { id: 'HAM-1' } })).status).toBe(
      'IDLE',
    );
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'REROUTE_PENDING',
    );
    const reroute = await prisma.routingDecision.findFirstOrThrow({
      where: { orderId: order.id, kind: 'REROUTE' },
    });
    expect(reroute.explanation).toContain(`Job ${job.id} was stopped on machine HAM-1`);
    await expectConsistent();
  });

  it('for a job already moved elsewhere, only confirms the CANCEL_JOB', async () => {
    const { job } = await runningOnHamburg();
    await hamburgGoesSilent();

    await sendEvent('HAM-1', 'JOB_CANCELLED', job.id);

    expect((await statusesOf(job.id)).job).toBe('RELEASED');
    expect((await commandsFor(job.id)).filter((c) => c.type === 'CANCEL_JOB')).toEqual([
      { type: 'CANCEL_JOB', status: 'ACKED' },
    ]);
    await expectConsistent();
  });
});

describe('a job the machine lost (heartbeats stop reporting it)', () => {
  // 30 real seconds at 60x: 30 simulated minutes.
  const GRACE = LOST_JOB_GRACE_REAL_MS * 60;
  const MINUTE = 60_000;

  // The simulator restarted mid-job: it is IDLE and has no job.
  const restartedHeartbeat = () => heartbeat('HAM-1', 'IDLE', null);

  it('is released and its order rerouted once the grace period has passed', async () => {
    const { order, job } = await runningOnHamburg();

    await restartedHeartbeat();
    clock.advance(GRACE - MINUTE);
    await restartedHeartbeat();
    expect((await statusesOf(job.id)).job).toBe('RUNNING');

    clock.advance(MINUTE);
    await restartedHeartbeat();
    await retryBlockedOrdersIfRequested();

    expect(await statusesOf(job.id)).toEqual({
      job: 'RELEASED',
      order: 'REROUTE_PENDING',
      machine: 'IDLE',
    });
    const reroute = await prisma.routingDecision.findFirstOrThrow({
      where: { orderId: order.id, kind: 'REROUTE' },
    });
    expect(reroute.explanation).toContain(`Machine HAM-1 stopped reporting job ${job.id}`);
    await expectConsistent();
  });

  it('starts the grace period again when a heartbeat reports the job', async () => {
    const { job } = await runningOnHamburg();

    await restartedHeartbeat();
    clock.advance(GRACE - MINUTE);
    // The machine was only briefly confused: it reports the job again.
    await heartbeat('HAM-1', 'RUNNING', job.id);
    clock.advance(GRACE - MINUTE);
    await restartedHeartbeat();

    expect((await statusesOf(job.id)).job).toBe('RUNNING');
  });

  it('is not lost when its JOB_COMPLETED arrives late, within the grace period', async () => {
    const { job } = await runningOnHamburg();

    // The machine finished, but its JOB_COMPLETED is being retried; heartbeats say IDLE.
    await restartedHeartbeat();
    clock.advance(GRACE - MINUTE);
    await restartedHeartbeat();
    await sendEvent('HAM-1', 'JOB_COMPLETED', job.id);
    clock.advance(GRACE);
    await restartedHeartbeat();

    expect(await statusesOf(job.id)).toEqual({
      job: 'COMPLETE',
      order: 'COMPLETE',
      machine: 'IDLE',
    });
    expect(
      (await prisma.machine.findUniqueOrThrow({ where: { id: 'HAM-1' } })).jobMissingSince,
    ).toBeNull();
    await expectConsistent();
  });

  it('restarts a grace period that began before the clock moved back, from now', async () => {
    const { job } = await runningOnHamburg();
    // Recorded before a restart moved the clock back 10 hours. Counting from it would wait
    // 10 hours more; counting from now takes one grace period.
    await prisma.machine.update({
      where: { id: 'HAM-1' },
      data: { jobMissingSince: new Date(clock.now().getTime() + 10 * HOUR) },
    });

    await restartedHeartbeat();
    clock.advance(GRACE);
    await restartedHeartbeat();

    expect((await statusesOf(job.id)).job).toBe('RELEASED');
  });
});

it('a machine failing mid-job reroutes its order', async () => {
  const { order, job } = await runningOnHamburg();

  const failure: MachineEventRequest = {
    eventId: randomUUID(),
    seq: seq++,
    type: 'MACHINE_FAILURE',
    payload: { jobId: job.id },
  };
  await api()
    .post('/api/machines/HAM-1/events')
    .set('Authorization', `Bearer ${env.INGEST_TOKEN}`)
    .send(failure);
  await retryBlockedOrdersIfRequested();

  expect((await statusesOf(job.id)).job).toBe('RELEASED');
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
    'REROUTE_PENDING',
  );
  await expectConsistent();
});

it('the whole life of a job: start, go silent, move, finish elsewhere', async () => {
  // 1. Approved on HAM-1, dispatched and started.
  const { order, job: hamJob } = await runningOnHamburg();
  await expectConsistent();

  // 2. HAM-1 goes silent mid-job: its job is released, a CANCEL_JOB waits for it, and the
  //    order is rerouted to LON-1.
  await hamburgGoesSilent();
  const reroute = await prisma.routingDecision.findFirstOrThrow({
    where: { orderId: order.id, kind: 'REROUTE' },
    include: { jobs: true },
  });
  expect(reroute.chosenMachineId).toBe('LON-1');
  await expectConsistent();

  // 3. The reroute is approved, dispatched to LON-1, and started there.
  await approve(reroute.id);
  const lonJob = reroute.jobs[0];
  if (!lonJob) throw new Error('The reroute booked no job');
  await dispatch({ plannedStart: lonJob.plannedStart.toISOString() });
  expect(await heartbeat('LON-1', 'IDLE', null)).toMatchObject([
    { type: 'START_JOB', payload: { jobId: lonJob.id } },
  ]);
  await sendEvent('LON-1', 'JOB_STARTED', lonJob.id);
  expect(await statusesOf(lonJob.id)).toEqual({
    job: 'RUNNING',
    order: 'IN_PRODUCTION',
    machine: 'RUNNING',
  });
  await expectConsistent();

  // 4. HAM-1 reconnects: it finished the old job meanwhile, which changes nothing. Its first
  //    heartbeat brings it back and hands it the CANCEL_JOB, which it confirms.
  await sendEvent('HAM-1', 'JOB_COMPLETED', hamJob.id);
  expect(await heartbeat('HAM-1', 'IDLE', null)).toMatchObject([
    { type: 'CANCEL_JOB', payload: { jobId: hamJob.id } },
  ]);
  await sendEvent('HAM-1', 'JOB_CANCELLED', hamJob.id);
  expect(await statusesOf(hamJob.id)).toEqual({
    job: 'RELEASED',
    order: 'IN_PRODUCTION',
    machine: 'IDLE',
  });
  await expectConsistent();

  // 5. LON-1 finishes: the order is complete, made exactly once.
  await sendEvent('LON-1', 'JOB_COMPLETED', lonJob.id);
  expect(await statusesOf(lonJob.id)).toEqual({
    job: 'COMPLETE',
    order: 'COMPLETE',
    machine: 'IDLE',
  });
  expect(await prisma.job.count({ where: { status: 'COMPLETE' } })).toBe(1);
  await expectConsistent();
});

describe('the consistency check catches job problems', () => {
  it('an order in production with no running job', async () => {
    const order = await createOrder({ status: 'IN_PRODUCTION' });

    expect(await findInconsistencies()).toContain(
      `Order ${order.id} is IN_PRODUCTION without a RUNNING job`,
    );
  });

  it('a complete order with no complete job', async () => {
    const order = await createOrder({ status: 'COMPLETE' });

    expect(await findInconsistencies()).toContain(
      `Order ${order.id} is COMPLETE without a COMPLETE job`,
    );
  });

  it('two running jobs on one machine', async () => {
    await createJob({ machineId: 'HAM-1', status: 'RUNNING' });
    await createJob({
      machineId: 'HAM-1',
      status: 'RUNNING',
      plannedStart: new Date(clock.now().getTime() + 2 * HOUR),
    });

    expect(await findInconsistencies()).toContain('Machine HAM-1 has 2 RUNNING jobs');
  });
});
