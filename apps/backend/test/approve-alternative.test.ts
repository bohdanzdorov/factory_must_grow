// Approving another viable candidate instead of the machine routing proposed:
// POST /api/decisions/:id/approve-alternative.
import { randomUUID } from 'node:crypto';
import {
  ErrorResponseSchema,
  OrderDecisionResultSchema,
  type MachineEventRequest,
} from '@factorymustgrow/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import type { ManualClock } from '../src/domain/clock.js';
import { retryBlockedOrdersIfRequested } from '../src/operations/blocked-orders.js';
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

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = new Date('2030-01-01T08:00:00.000Z');

let clock: ManualClock;
let seq = 1;

// Three 3-axis mills that ship to Germany in 1, 2 and 3 days, so routing ranks HAM-1, LON-1,
// KYI-1 in that order. HAM-TURN only turns, so routing rules it out.
beforeEach(async () => {
  clock = useManualClock(T0, 60);
  for (const [siteId, days] of [
    ['HAM', 1],
    ['LON', 2],
    ['KYI', 3],
  ] as const) {
    await createSite({ id: siteId });
    await createMachine({ id: `${siteId}-1`, siteId });
    await createShippingLeadTime({ siteId, destination: 'DE', days });
  }
  await createMachine({
    id: 'HAM-TURN',
    siteId: 'HAM',
    capabilities: [{ capability: 'TURNING', cycleMinutesPerPart: 5 }],
  });
});

async function route(orderId: string) {
  const res = await api().post(`/api/orders/${orderId}/route`);
  expect(res.status).toBe(201);
  return OrderDecisionResultSchema.parse(res.body).decision;
}

// A new order with a proposal on HAM-1.
async function proposal() {
  const order = await createOrder();
  const decision = await route(order.id);
  expect(decision.chosenMachineId).toBe('HAM-1');
  return { order, decision };
}

const approveAlternative = (decisionId: string, machineId: string) =>
  api().post(`/api/decisions/${decisionId}/approve-alternative`).send({ machineId });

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

// Everything that matters about a decision and its order, to check nothing changed.
async function stateOf(decisionId: string) {
  const decision = await prisma.routingDecision.findUniqueOrThrow({
    where: { id: decisionId },
    include: { jobs: true, order: true },
  });
  return {
    decision: decision.status,
    order: decision.order.status,
    jobs: decision.jobs.map((job) => job.status),
    decisionsOfOrder: await prisma.routingDecision.count({ where: { orderId: decision.orderId } }),
  };
}

function expectRefused(res: { status: number; body: unknown }, status: number, text: RegExp) {
  expect(res.status).toBe(status);
  expect(ErrorResponseSchema.parse(res.body).error.message).toMatch(text);
}

describe('POST /api/decisions/:id/approve-alternative', () => {
  it('approves the chosen candidate as a new decision that replaces the proposal', async () => {
    const { order, decision } = await proposal();
    const lon = decision.candidates.find((candidate) => candidate.machineId === 'LON-1');

    const res = await approveAlternative(decision.id, 'LON-1');

    expect(res.status).toBe(200);
    const result = OrderDecisionResultSchema.parse(res.body);
    expect(result.order.status).toBe('APPROVED');
    expect(result.decision).toMatchObject({
      kind: 'INITIAL',
      status: 'APPROVED',
      chosenMachineId: 'LON-1',
      supersedesId: decision.id,
      // The same snapshot of candidates the operator chose from.
      candidates: decision.candidates,
    });
    expect(result.decision.id).not.toBe(decision.id);
    expect(result.decision.explanation).toMatch(
      /^Operator chose LON-1 at LON \(rank 2\) instead of the proposed HAM-1: /,
    );
    // Booked in exactly the slot routing found for it.
    expect(result.decision.jobs).toMatchObject([
      {
        machineId: 'LON-1',
        status: 'PLANNED',
        plannedStart: lon?.earliestStart,
        plannedEnd: lon?.finishAt,
      },
    ]);

    // The proposal is replaced, not rejected, and its slot is free.
    expect(await stateOf(decision.id)).toMatchObject({
      decision: 'SUPERSEDED',
      order: 'APPROVED',
      jobs: ['CANCELLED'],
    });
    const original = await prisma.routingDecision.findUniqueOrThrow({
      where: { id: decision.id },
    });
    expect(original.explanation).toBe(decision.explanation);
    expect(original.rejectionNote).toBeNull();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      status: 'APPROVED',
    });
    expect(await findInconsistencies()).toEqual([]);
  });

  it('frees the proposed slot for other orders', async () => {
    const { decision } = await proposal();
    await approveAlternative(decision.id, 'LON-1');

    const next = await route((await createOrder()).id);

    expect(next.chosenMachineId).toBe('HAM-1');
    expect(next.jobs[0]?.plannedStart).toBe(decision.jobs[0]?.plannedStart);
  });

  it('does nothing more when the same choice is sent twice', async () => {
    const { order, decision } = await proposal();

    const first = await approveAlternative(decision.id, 'LON-1');
    const second = await approveAlternative(decision.id, 'LON-1');

    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(await prisma.routingDecision.count({ where: { orderId: order.id } })).toBe(2);
    expect(await prisma.job.count({ where: { machineId: 'LON-1' } })).toBe(1);
  });

  it('refuses a different choice once one was approved', async () => {
    const { decision } = await proposal();
    await approveAlternative(decision.id, 'LON-1');

    expectRefused(await approveAlternative(decision.id, 'KYI-1'), 409, /is SUPERSEDED/);
  });

  it('refuses a decision that is no longer a proposal', async () => {
    const { decision } = await proposal();
    await api().post(`/api/decisions/${decision.id}/approve`);

    expectRefused(await approveAlternative(decision.id, 'LON-1'), 409, /is APPROVED/);
  });

  it.each([
    ['the proposed machine', 'HAM-1', /already the proposed machine/],
    ['a machine routing ruled out', 'HAM-TURN', /ruled out by routing \(MISSING_CAPABILITY\)/],
    ['a machine that is not a candidate', 'NOPE-1', /not a candidate/],
  ])('refuses %s with 400 and changes nothing', async (_, machineId, message) => {
    const { decision } = await proposal();
    const before = await stateOf(decision.id);

    expectRefused(await approveAlternative(decision.id, machineId), 400, message);

    expect(await stateOf(decision.id)).toEqual(before);
  });

  it('refuses a missing machine id', async () => {
    const { decision } = await proposal();

    const res = await api().post(`/api/decisions/${decision.id}/approve-alternative`).send({});

    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown decision', async () => {
    const res = await approveAlternative(randomUUID(), 'LON-1');

    expect(res.status).toBe(404);
  });

  it('refuses when another order took the slot after routing, and changes nothing', async () => {
    const { decision } = await proposal();
    const lon = decision.candidates.find((candidate) => candidate.machineId === 'LON-1');
    await createJob({
      machineId: 'LON-1',
      plannedStart: new Date(lon?.earliestStart ?? ''),
      plannedEnd: new Date(lon?.finishAt ?? ''),
    });
    const before = await stateOf(decision.id);

    expectRefused(
      await approveAlternative(decision.id, 'LON-1'),
      409,
      /slot on LON-1 was taken by another order/,
    );

    // The proposal still holds its own slot and can be approved as it is.
    expect(await stateOf(decision.id)).toEqual(before);
    expect(before).toMatchObject({ decision: 'PROPOSED', order: 'ROUTED', jobs: ['PLANNED'] });
  });

  it.each(['ERROR', 'OFFLINE'] as const)(
    'refuses a candidate whose machine is %s, and changes nothing',
    async (status) => {
      const { decision } = await proposal();
      await prisma.machine.update({ where: { id: 'LON-1' }, data: { status } });
      const before = await stateOf(decision.id);

      expectRefused(
        await approveAlternative(decision.id, 'LON-1'),
        409,
        new RegExp(`Machine LON-1 is ${status}, so it can't take this order`),
      );

      expect(await stateOf(decision.id)).toEqual(before);
    },
  );

  it('refuses a candidate whose site is down, and changes nothing', async () => {
    const { decision } = await proposal();
    await prisma.site.update({ where: { id: 'LON' }, data: { status: 'DOWN' } });
    const before = await stateOf(decision.id);

    expectRefused(
      await approveAlternative(decision.id, 'LON-1'),
      409,
      /Site LON is DOWN, so it can't take this order/,
    );

    expect(await stateOf(decision.id)).toEqual(before);
  });

  it('refuses a candidate whose slot has already started, and changes nothing', async () => {
    // HAM-1 is busy for 5 hours, so it starts later than LON-1 but still ranks first: it
    // ships a day sooner.
    await createJob({
      machineId: 'HAM-1',
      plannedStart: T0,
      plannedEnd: new Date(T0.getTime() + 5 * HOUR),
    });
    const { decision } = await proposal();
    const lon = decision.candidates.find((candidate) => candidate.machineId === 'LON-1');
    expect(lon?.rank).toBe(2);
    expect(Date.parse(lon?.earliestStart ?? '')).toBeLessThan(
      Date.parse(decision.jobs[0]?.plannedStart ?? ''),
    );
    clock.set(new Date(Date.parse(lon?.earliestStart ?? '') + MINUTE));
    const before = await stateOf(decision.id);

    expectRefused(
      await approveAlternative(decision.id, 'LON-1'),
      409,
      /slot on LON-1 has already started/,
    );

    expect(await stateOf(decision.id)).toEqual(before);
  });

  it('expires a proposal whose own slot has started, as approving it would', async () => {
    const { decision } = await proposal();
    clock.set(new Date(Date.parse(decision.jobs[0]?.plannedStart ?? '') + MINUTE));

    expectRefused(await approveAlternative(decision.id, 'LON-1'), 409, /has expired/);

    expect(await stateOf(decision.id)).toMatchObject({
      decision: 'EXPIRED',
      order: 'DRAFT',
      jobs: ['CANCELLED'],
    });
  });
});

describe('approving another candidate of a reroute', () => {
  // An order approved on HAM-1, whose failure leaves a reroute proposal on LON-1 with KYI-1
  // as rank 2.
  async function reroute() {
    const { order, decision } = await proposal();
    await api().post(`/api/decisions/${decision.id}/approve`);
    await reportFailure('HAM-1');
    const proposed = await prisma.routingDecision.findFirstOrThrow({
      where: { orderId: order.id, status: 'PROPOSED' },
    });
    expect(proposed).toMatchObject({ kind: 'REROUTE', chosenMachineId: 'LON-1' });
    return { order, approved: decision, proposed };
  }

  it('approves it, and the released job stays released', async () => {
    const { order, approved, proposed } = await reroute();

    const res = await approveAlternative(proposed.id, 'KYI-1');

    expect(res.status).toBe(200);
    const result = OrderDecisionResultSchema.parse(res.body);
    expect(result.order.status).toBe('APPROVED');
    expect(result.decision).toMatchObject({
      kind: 'REROUTE',
      status: 'APPROVED',
      chosenMachineId: 'KYI-1',
      supersedesId: proposed.id,
    });
    expect(await stateOf(proposed.id)).toMatchObject({
      decision: 'SUPERSEDED',
      jobs: ['CANCELLED'],
    });
    expect(await stateOf(approved.id)).toMatchObject({ decision: 'APPROVED', jobs: ['RELEASED'] });
    expect(await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({
      status: 'APPROVED',
    });
    expect(await findInconsistencies()).toEqual([]);
  });

  it('links the next reroute to the chosen decision when its machine fails too', async () => {
    const { order, proposed } = await reroute();
    const chosen = OrderDecisionResultSchema.parse(
      (await approveAlternative(proposed.id, 'KYI-1')).body,
    ).decision;

    await reportFailure('KYI-1');

    const next = await prisma.routingDecision.findFirstOrThrow({
      where: { orderId: order.id, status: 'PROPOSED' },
    });
    expect(next).toMatchObject({
      kind: 'REROUTE',
      supersedesId: chosen.id,
      chosenMachineId: 'LON-1',
    });
    expect(await findInconsistencies()).toEqual([]);
  });
});
