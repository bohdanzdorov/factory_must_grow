import {
  ErrorResponseSchema,
  SiteDetailSchema,
  SiteEventSchema,
  SiteQueueSchema,
  SiteSchema,
} from '@factorymustgrow/shared';
import { describe, expect, it } from 'vitest';
import { api } from './helpers/api.js';
import {
  createJob,
  createMachine,
  createMachineEvent,
  createOrder,
  createRoutingDecision,
  createSite,
} from './helpers/factories.js';

const HOUR_MS = 60 * 60 * 1000;

describe('GET /api/sites', () => {
  it('lists sites sorted by id', async () => {
    await createSite({ id: 'LON', name: 'London', country: 'GB' });
    await createSite({ id: 'HAM', name: 'Hamburg', country: 'DE' });

    const res = await api().get('/api/sites');

    expect(res.status).toBe(200);
    const sites = SiteSchema.array().parse(res.body);
    expect(sites.map((site) => site.id)).toEqual(['HAM', 'LON']);
  });

  it("returns each site's city and coordinates for the network map", async () => {
    await createSite({ id: 'LON', city: 'London', latitude: 51.5072, longitude: -0.1276 });

    const res = await api().get('/api/sites');

    expect(res.status).toBe(200);
    const [site] = SiteSchema.array().parse(res.body);
    expect(site).toMatchObject({ city: 'London', latitude: 51.5072, longitude: -0.1276 });
  });

  it('returns an empty list when there are no sites', async () => {
    const res = await api().get('/api/sites');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe('GET /api/sites/:id', () => {
  it('returns the site with its machines and their capabilities', async () => {
    await createSite({ id: 'HAM', name: 'Hamburg' });
    await createMachine({
      id: 'HAM-MILL5-1',
      siteId: 'HAM',
      capabilities: [
        { capability: 'MILLING_5_AXIS', cycleMinutesPerPart: 12 },
        { capability: 'MILLING_3_AXIS', cycleMinutesPerPart: 10.5 },
      ],
    });

    const res = await api().get('/api/sites/HAM');

    expect(res.status).toBe(200);
    const site = SiteDetailSchema.parse(res.body);
    expect(site.name).toBe('Hamburg');
    expect(site.machines).toHaveLength(1);
    expect(site.machines[0]?.capabilities).toEqual([
      { capability: 'MILLING_3_AXIS', cycleMinutesPerPart: 10.5 },
      { capability: 'MILLING_5_AXIS', cycleMinutesPerPart: 12 },
    ]);
  });

  it('returns 404 for an unknown site', async () => {
    const res = await api().get('/api/sites/NOPE');

    expect(res.status).toBe(404);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe('Site not found: NOPE');
  });
});

describe('GET /api/sites/:id/queue', () => {
  it("lists each machine's active jobs, running first, then planned by start", async () => {
    const site = await createSite({ id: 'HAM' });
    const machine = await createMachine({ id: 'HAM-1', siteId: site.id });
    const base = new Date('2026-12-01T08:00:00Z').getTime();
    const later = await createJob({
      machineId: machine.id,
      plannedStart: new Date(base + 3 * HOUR_MS),
    });
    const sooner = await createJob({
      machineId: machine.id,
      plannedStart: new Date(base + 1 * HOUR_MS),
    });
    // Planned to start last but already running: the machine is doing it now.
    const running = await createJob({
      machineId: machine.id,
      status: 'RUNNING',
      plannedStart: new Date(base + 5 * HOUR_MS),
    });

    const res = await api().get('/api/sites/HAM/queue');

    expect(res.status).toBe(200);
    const queue = SiteQueueSchema.parse(res.body);
    expect(queue.machines.map((m) => m.id)).toEqual(['HAM-1']);
    expect(queue.machines[0]?.jobs.map((job) => job.id)).toEqual([running.id, sooner.id, later.id]);
  });

  it('leaves out jobs that no longer hold a slot', async () => {
    const machine = await createMachine({ siteId: (await createSite({ id: 'HAM' })).id });
    const base = new Date('2026-12-01T08:00:00Z').getTime();
    const statuses = ['COMPLETE', 'RELEASED', 'CANCELLED'] as const;
    for (const [index, status] of statuses.entries()) {
      await createJob({
        machineId: machine.id,
        status,
        plannedStart: new Date(base + index * HOUR_MS),
      });
    }

    const res = await api().get('/api/sites/HAM/queue');

    expect(res.status).toBe(200);
    expect(SiteQueueSchema.parse(res.body).machines[0]?.jobs).toEqual([]);
  });

  it("includes each job's decision and order", async () => {
    const machine = await createMachine({ siteId: (await createSite({ id: 'HAM' })).id });
    const order = await createOrder({ partName: 'Bracket', quantity: 40, status: 'ROUTED' });
    const decision = await createRoutingDecision({
      orderId: order.id,
      chosenMachineId: machine.id,
      status: 'PROPOSED',
    });
    const job = await createJob({ machineId: machine.id, routingDecisionId: decision.id });

    const res = await api().get('/api/sites/HAM/queue');

    expect(res.status).toBe(200);
    expect(SiteQueueSchema.parse(res.body).machines[0]?.jobs).toEqual([
      {
        id: job.id,
        status: 'PLANNED',
        plannedStart: job.plannedStart.toISOString(),
        plannedEnd: job.plannedEnd.toISOString(),
        decision: { id: decision.id, kind: 'INITIAL', status: 'PROPOSED' },
        order: { id: order.id, partName: 'Bracket', quantity: 40, status: 'ROUTED' },
      },
    ]);
  });

  it("leaves out other sites' machines and jobs", async () => {
    await createMachine({ id: 'HAM-1', siteId: (await createSite({ id: 'HAM' })).id });
    const other = await createMachine({ siteId: (await createSite({ id: 'LON' })).id });
    await createJob({ machineId: other.id });

    const res = await api().get('/api/sites/HAM/queue');

    expect(res.status).toBe(200);
    const queue = SiteQueueSchema.parse(res.body);
    expect(queue.machines.map((m) => m.id)).toEqual(['HAM-1']);
    expect(queue.machines[0]?.jobs).toEqual([]);
  });

  it('returns 404 for an unknown site', async () => {
    const res = await api().get('/api/sites/NOPE/queue');

    expect(res.status).toBe(404);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe('Site not found: NOPE');
  });
});

describe('GET /api/sites/:id/events', () => {
  it("lists the site's machine events, newest first", async () => {
    const site = await createSite({ id: 'HAM' });
    const machineA = await createMachine({ id: 'HAM-1', siteId: site.id });
    const machineB = await createMachine({ id: 'HAM-2', siteId: site.id });
    const base = new Date('2026-12-01T08:00:00Z').getTime();
    await createMachineEvent({
      machineId: machineA.id,
      type: 'JOB_STARTED',
      seq: 10n,
      payload: { jobId: 'job-1' },
      receivedAt: new Date(base),
    });
    await createMachineEvent({
      machineId: machineB.id,
      type: 'MACHINE_FAILURE',
      seq: 20n,
      receivedAt: new Date(base + 60_000),
      stale: true,
    });

    const res = await api().get('/api/sites/HAM/events');

    expect(res.status).toBe(200);
    expect(SiteEventSchema.array().parse(res.body)).toMatchObject([
      {
        machineId: 'HAM-2',
        type: 'MACHINE_FAILURE',
        seq: '20',
        jobId: null,
        receivedAt: new Date(base + 60_000).toISOString(),
        stale: true,
      },
      {
        machineId: 'HAM-1',
        type: 'JOB_STARTED',
        seq: '10',
        jobId: 'job-1',
        receivedAt: new Date(base).toISOString(),
        stale: false,
      },
    ]);
  });

  it('returns only the latest `limit` events', async () => {
    const machine = await createMachine({ siteId: (await createSite({ id: 'HAM' })).id });
    const base = new Date('2026-12-01T08:00:00Z').getTime();
    for (let i = 1; i <= 3; i++) {
      await createMachineEvent({
        machineId: machine.id,
        seq: BigInt(i),
        receivedAt: new Date(base + i * 1000),
      });
    }

    const res = await api().get('/api/sites/HAM/events?limit=2');

    expect(res.status).toBe(200);
    expect(
      SiteEventSchema.array()
        .parse(res.body)
        .map((event) => event.seq),
    ).toEqual(['3', '2']);
  });

  it("leaves out other sites' events", async () => {
    await createSite({ id: 'HAM' });
    const other = await createMachine({ siteId: (await createSite({ id: 'LON' })).id });
    await createMachineEvent({ machineId: other.id });

    const res = await api().get('/api/sites/HAM/events');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('rejects a limit outside 1 to 100', async () => {
    await createSite({ id: 'HAM' });

    const res = await api().get('/api/sites/HAM/events?limit=500');

    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown site', async () => {
    const res = await api().get('/api/sites/NOPE/events');

    expect(res.status).toBe(404);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe('Site not found: NOPE');
  });
});
