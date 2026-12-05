// Loading the seed data, which `npm run db:seed` and every start of the API container do.
import { describe, expect, it } from 'vitest';
import { seedDatabase } from '../prisma/seed-database.js';
import { machines, orders, sites } from '../prisma/seed-data.js';
import { prisma } from '../src/config/prisma.js';
import { createOrder } from './helpers/factories.js';

const NOW = Date.parse('2030-01-01T08:00:00.000Z');

describe('seedDatabase', () => {
  it('replaces all data with the seed, deadlines counted from now', async () => {
    const leftover = await createOrder();

    await seedDatabase(prisma, NOW);

    expect(await prisma.site.count()).toBe(sites.length);
    expect(await prisma.machine.count()).toBe(machines.length);
    expect(await prisma.order.count()).toBe(orders.length);
    expect(await prisma.order.findUnique({ where: { id: leftover.id } })).toBeNull();
    const order = await prisma.order.findFirstOrThrow({ orderBy: { deadline: 'asc' } });
    expect(order.createdAt.getTime()).toBe(NOW);
    expect(order.deadline.getTime()).toBeGreaterThan(NOW);
  });
});
