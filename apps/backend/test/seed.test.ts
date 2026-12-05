// Loading the seed data, which `npm run db:seed`, every start of the API container and the
// demo reset do.
import { describe, expect, it } from 'vitest';
import { transaction } from '../src/config/database.js';
import { prisma } from '../src/config/prisma.js';
import { machines, orders, sites } from '../src/seed/seed-data.js';
import { createOrder } from './helpers/factories.js';

const NOW = new Date('2030-01-01T08:00:00.000Z');

describe('seed', () => {
  it('replaces all data with the seed, deadlines counted from now', async () => {
    const leftover = await createOrder();

    await transaction((tx) => tx.seed.replaceAll(NOW));

    expect(await prisma.site.count()).toBe(sites.length);
    expect(await prisma.machine.count()).toBe(machines.length);
    expect(await prisma.order.count()).toBe(orders.length);
    expect(await prisma.order.findUnique({ where: { id: leftover.id } })).toBeNull();
    const order = await prisma.order.findFirstOrThrow({ orderBy: { deadline: 'asc' } });
    expect(order.createdAt).toEqual(NOW);
    expect(order.deadline.getTime()).toBeGreaterThan(NOW.getTime());
  });

  it('gives every machine a RESET command', async () => {
    await transaction((tx) => tx.seed.replaceAll(NOW));

    const commands = await prisma.command.findMany();
    expect(commands.map((command) => command.machineId).sort()).toEqual(
      machines.map((machine) => machine.id).sort(),
    );
    for (const command of commands) {
      expect(command).toMatchObject({ type: 'RESET', status: 'PENDING', createdAt: NOW });
    }
  });
});
