import {
  ErrorResponseSchema,
  HeartbeatResponseSchema,
  MachineSchema,
  QueuedCommandSchema,
} from '@factorymustgrow/shared';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { api } from './helpers/api.js';
import { createCommand, createMachine, createSite } from './helpers/factories.js';

describe('GET /api/machines', () => {
  it('lists all machines', async () => {
    await createMachine({ id: 'M-2' });
    await createMachine({ id: 'M-1' });

    const res = await api().get('/api/machines');

    expect(res.status).toBe(200);
    expect(
      MachineSchema.array()
        .parse(res.body)
        .map((machine) => machine.id),
    ).toEqual(['M-1', 'M-2']);
  });

  it('filters by site', async () => {
    await createSite({ id: 'HAM' });
    await createSite({ id: 'KYI' });
    await createMachine({ id: 'HAM-1', siteId: 'HAM' });
    await createMachine({ id: 'KYI-1', siteId: 'KYI' });

    const res = await api().get('/api/machines?siteId=KYI');

    expect(res.status).toBe(200);
    expect(
      MachineSchema.array()
        .parse(res.body)
        .map((machine) => machine.id),
    ).toEqual(['KYI-1']);
  });
});

describe('GET /api/machines/:id', () => {
  it('returns the machine without its internal sequence number', async () => {
    // A BigInt like this would crash JSON encoding if it were included.
    await createMachine({ id: 'M-1', lastSeq: 1_762_700_000_000n });

    const res = await api().get('/api/machines/M-1');

    expect(res.status).toBe(200);
    expect(MachineSchema.parse(res.body).id).toBe('M-1');
    expect(res.body).not.toHaveProperty('lastSeq');
  });

  it('returns 404 for an unknown machine', async () => {
    const res = await api().get('/api/machines/NOPE');

    expect(res.status).toBe(404);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe('Machine not found: NOPE');
  });
});

describe('POST /api/machines/:id/fail', () => {
  it.each(['IDLE', 'RUNNING'] as const)(
    'queues a FAIL for a machine that is %s',
    async (status) => {
      const machine = await createMachine({ status });

      const res = await api().post(`/api/machines/${machine.id}/fail`);

      expect(res.status).toBe(202);
      const command = QueuedCommandSchema.parse(res.body);
      expect(command).toMatchObject({ machineId: machine.id, type: 'FAIL' });
      const stored = await prisma.command.findMany({ where: { machineId: machine.id } });
      expect(stored).toMatchObject([
        { id: command.id, type: 'FAIL', status: 'PENDING', payload: {} },
      ]);
    },
  );

  it("doesn't change the machine's status: only its MACHINE_FAILURE event does", async () => {
    const machine = await createMachine({ status: 'RUNNING' });

    await api().post(`/api/machines/${machine.id}/fail`);

    const stored = await prisma.machine.findUniqueOrThrow({ where: { id: machine.id } });
    expect(stored.status).toBe('RUNNING');
  });

  it('hands the FAIL to the machine with its next heartbeat', async () => {
    const machine = await createMachine();
    const queued = QueuedCommandSchema.parse(
      (await api().post(`/api/machines/${machine.id}/fail`)).body,
    );

    const res = await api()
      .post(`/api/machines/${machine.id}/heartbeat`)
      .set('Authorization', `Bearer ${env.INGEST_TOKEN}`)
      .send({ state: 'IDLE', jobId: null });

    expect(res.status).toBe(200);
    expect(HeartbeatResponseSchema.parse(res.body).commands).toEqual([
      { id: queued.id, type: 'FAIL', payload: {} },
    ]);
  });

  it.each(['ERROR', 'OFFLINE'] as const)('refuses a machine that is %s', async (status) => {
    const machine = await createMachine({ id: 'HAM-1', status });

    const res = await api().post('/api/machines/HAM-1/fail');

    expect(res.status).toBe(409);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe(
      `Machine HAM-1 is ${status}; only an IDLE or RUNNING machine can be made to fail.`,
    );
    expect(await prisma.command.count({ where: { machineId: machine.id } })).toBe(0);
  });

  it('returns the open FAIL instead of queuing a second one', async () => {
    const machine = await createMachine();

    const first = await api().post(`/api/machines/${machine.id}/fail`);
    const second = await api().post(`/api/machines/${machine.id}/fail`);

    expect(second.status).toBe(202);
    expect(QueuedCommandSchema.parse(second.body).id).toBe(
      QueuedCommandSchema.parse(first.body).id,
    );
    expect(await prisma.command.count({ where: { machineId: machine.id } })).toBe(1);
  });

  it('refuses a machine that went OFFLINE, even with a FAIL still open', async () => {
    const machine = await createMachine({ status: 'OFFLINE' });
    await createCommand({ machineId: machine.id, type: 'FAIL', status: 'DELIVERED' });

    const res = await api().post(`/api/machines/${machine.id}/fail`);

    expect(res.status).toBe(409);
  });

  it('queues one FAIL when two requests arrive at the same moment', async () => {
    const machine = await createMachine();

    const results = await Promise.all([
      api().post(`/api/machines/${machine.id}/fail`),
      api().post(`/api/machines/${machine.id}/fail`),
    ]);

    expect(results.map((res) => res.status)).toEqual([202, 202]);
    expect(await prisma.command.count({ where: { machineId: machine.id } })).toBe(1);
  });

  it('queues a new FAIL once the previous one was confirmed', async () => {
    const machine = await createMachine();
    const old = await createCommand({ machineId: machine.id, type: 'FAIL', status: 'ACKED' });

    const res = await api().post(`/api/machines/${machine.id}/fail`);

    expect(res.status).toBe(202);
    expect(QueuedCommandSchema.parse(res.body).id).not.toBe(old.id);
  });

  it('returns 404 for an unknown machine', async () => {
    const res = await api().post('/api/machines/NOPE/fail');

    expect(res.status).toBe(404);
    expect(ErrorResponseSchema.parse(res.body).error.message).toBe('Machine not found: NOPE');
  });
});

describe('POST /api/machines/:id/reset', () => {
  it('queues a RESET for a machine in ERROR', async () => {
    const machine = await createMachine({ status: 'ERROR' });

    const res = await api().post(`/api/machines/${machine.id}/reset`);

    expect(res.status).toBe(202);
    expect(QueuedCommandSchema.parse(res.body)).toMatchObject({
      machineId: machine.id,
      type: 'RESET',
    });
    const stored = await prisma.command.findMany({ where: { machineId: machine.id } });
    expect(stored).toMatchObject([{ type: 'RESET', status: 'PENDING' }]);
  });

  it.each(['IDLE', 'RUNNING', 'OFFLINE'] as const)(
    'refuses a machine that is %s',
    async (status) => {
      await createMachine({ id: 'HAM-1', status });

      const res = await api().post('/api/machines/HAM-1/reset');

      expect(res.status).toBe(409);
      expect(ErrorResponseSchema.parse(res.body).error.message).toBe(
        `Machine HAM-1 is ${status}; only a machine in ERROR can be reset.`,
      );
    },
  );

  it('returns the open RESET instead of queuing a second one', async () => {
    const machine = await createMachine({ status: 'ERROR' });

    const first = await api().post(`/api/machines/${machine.id}/reset`);
    const second = await api().post(`/api/machines/${machine.id}/reset`);

    expect(QueuedCommandSchema.parse(second.body).id).toBe(
      QueuedCommandSchema.parse(first.body).id,
    );
    expect(await prisma.command.count({ where: { machineId: machine.id } })).toBe(1);
  });
});
