// The reroutes waiting for an operator: GET /api/reroutes.
import { randomUUID } from 'node:crypto';
import {
  OrderDecisionResultSchema,
  RerouteReviewSchema,
  type MachineEventRequest,
} from '@factorymustgrow/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { retryBlockedOrdersIfRequested } from '../src/operations/blocked-orders.js';
import { api } from './helpers/api.js';
import { useManualClock } from './helpers/clock.js';
import {
  createMachine,
  createOrder,
  createShippingLeadTime,
  createSite,
} from './helpers/factories.js';

const T0 = new Date('2030-01-01T08:00:00.000Z');

let seq = 1;

// Three 3-axis mills that ship to Germany in 1, 2 and 3 days, so routing prefers HAM-1, then
// LON-1, then KYI-1.
beforeEach(async () => {
  useManualClock(T0, 60);
  for (const [siteId, days] of [
    ['HAM', 1],
    ['LON', 2],
    ['KYI', 3],
  ] as const) {
    await createSite({ id: siteId });
    await createMachine({ id: `${siteId}-1`, siteId });
    await createShippingLeadTime({ siteId, destination: 'DE', days });
  }
});

async function route(orderId: string) {
  const res = await api().post(`/api/orders/${orderId}/route`);
  expect(res.status).toBe(201);
  return OrderDecisionResultSchema.parse(res.body).decision;
}

async function approve(decisionId: string) {
  const res = await api().post(`/api/decisions/${decisionId}/approve`);
  expect(res.status).toBe(200);
}

// A new order, routed and approved; returns the order and its approved job's id.
async function approvedOrder() {
  const order = await createOrder();
  const decision = await route(order.id);
  await approve(decision.id);
  return { order, jobId: decision.jobs[0]?.id ?? '' };
}

// Sends MACHINE_FAILURE, then runs the background retry that reroutes the waiting orders.
async function reportFailure(machineId: string) {
  const body: MachineEventRequest = {
    eventId: randomUUID(),
    seq: seq++,
    type: 'MACHINE_FAILURE',
    payload: {},
  };
  const res = await api()
    .post(`/api/machines/${machineId}/events`)
    .set('Authorization', `Bearer ${env.INGEST_TOKEN}`)
    .send(body);
  expect(res.status).toBe(200);
  await retryBlockedOrdersIfRequested();
}

async function listReroutes() {
  const res = await api().get('/api/reroutes');
  expect(res.status).toBe(200);
  return RerouteReviewSchema.array().parse(res.body);
}

const openProposalOf = (orderId: string) =>
  prisma.routingDecision.findFirstOrThrow({ where: { orderId, status: 'PROPOSED' } });

describe('GET /api/reroutes', () => {
  it('is empty when nothing waits for a reroute approval', async () => {
    // A first proposal waiting for approval is not a reroute.
    await route((await createOrder()).id);

    expect(await listReroutes()).toEqual([]);
  });

  it('lists a reroute with its proposal and the job the failure released', async () => {
    const { order, jobId } = await approvedOrder();
    await reportFailure('HAM-1');

    const reroutes = await listReroutes();

    expect(reroutes).toHaveLength(1);
    expect(reroutes[0]).toMatchObject({
      order: { id: order.id, status: 'REROUTE_PENDING' },
      decision: { kind: 'REROUTE', status: 'PROPOSED', chosenMachineId: 'LON-1' },
      releasedJob: { id: jobId, machineId: 'HAM-1', siteId: 'HAM', status: 'RELEASED' },
    });
    expect(reroutes[0]?.decision.explanation).toMatch(/^Machine HAM-1 failed \(ERROR\)\. /);
  });

  it('finds the released job when the first proposed machine failed too', async () => {
    const { order, jobId } = await approvedOrder();
    await reportFailure('HAM-1');
    // LON-1 fails before anyone approves the reroute: KYI-1 is proposed instead.
    await reportFailure('LON-1');

    const reroutes = await listReroutes();

    expect(reroutes).toHaveLength(1);
    expect(reroutes[0]).toMatchObject({
      order: { id: order.id },
      decision: { chosenMachineId: 'KYI-1' },
      releasedJob: { id: jobId, machineId: 'HAM-1' },
    });
  });

  it('shows the latest released job after an approved reroute fails again', async () => {
    const { order } = await approvedOrder();
    await reportFailure('HAM-1');
    const firstReroute = await openProposalOf(order.id);
    await approve(firstReroute.id);
    const lonJob = await prisma.job.findFirstOrThrow({
      where: { routingDecisionId: firstReroute.id },
    });

    await reportFailure('LON-1');

    const reroutes = await listReroutes();
    expect(reroutes[0]).toMatchObject({
      decision: { chosenMachineId: 'KYI-1', supersedesId: firstReroute.id },
      releasedJob: { id: lonJob.id, machineId: 'LON-1', siteId: 'LON' },
    });
  });

  it('has no released job when the failure only replaced an unapproved proposal', async () => {
    const order = await createOrder();
    await route(order.id);
    await reportFailure('HAM-1');

    const reroutes = await listReroutes();

    expect(reroutes).toHaveLength(1);
    expect(reroutes[0]).toMatchObject({
      order: { id: order.id },
      decision: { kind: 'REROUTE', chosenMachineId: 'LON-1' },
      releasedJob: null,
    });
  });

  it('puts the proposal that starts first, and so expires first, at the top', async () => {
    await approvedOrder();
    await approvedOrder();
    await approvedOrder();
    await reportFailure('HAM-1');

    const reroutes = await listReroutes();

    expect(reroutes).toHaveLength(3);
    const starts = reroutes.map((reroute) =>
      Date.parse(reroute.decision.jobs[0]?.plannedStart ?? ''),
    );
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it('drops a reroute once it is approved', async () => {
    const { order } = await approvedOrder();
    await reportFailure('HAM-1');

    await approve((await openProposalOf(order.id)).id);

    expect(await listReroutes()).toEqual([]);
  });
});
