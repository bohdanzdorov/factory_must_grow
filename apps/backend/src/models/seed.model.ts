// Replacing every table's data with the seed in seed/seed-data.ts. Used by prisma/seed.ts
// (`npm run db:seed`) and by the demo reset (services/demo.service.ts). Described in
// docs/seed-data.md.
import type { DbClient } from '../config/prisma.js';
import { machines, orders, shippingDays, sites } from '../seed/seed-data.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export function seedModel(db: DbClient) {
  return {
    // Deletes all data and loads the seed. Deadlines are counted from `now`, in simulated
    // time. Run it in a transaction, so nobody sees the tables half empty.
    //
    // Every machine also gets a RESET command. Machine simulators may still be running when
    // the data is replaced, busy with jobs that no longer exist, and a machine reporting a
    // running job stays OFFLINE until something stops it (operations/machine-recovery.ts).
    // A RESET stops whatever the simulator is doing, and its MACHINE_RESET brings the machine
    // back as IDLE, so every machine starts clean however it is seeded.
    async replaceAll(now: Date): Promise<void> {
      // Children before parents, so foreign keys never block a delete.
      await db.command.deleteMany();
      await db.machineEvent.deleteMany();
      await db.routingCandidate.deleteMany();
      await db.job.deleteMany();
      await db.routingDecision.deleteMany();
      await db.order.deleteMany();
      await db.shippingLeadTime.deleteMany();
      await db.machineCapability.deleteMany();
      await db.machine.deleteMany();
      await db.site.deleteMany();

      await db.site.createMany({ data: sites });
      await db.machine.createMany({
        data: machines.map(({ id, siteId, name }) => ({ id, siteId, name })),
      });
      await db.machineCapability.createMany({
        data: machines.flatMap((machine) =>
          machine.capabilities.map((capability) => ({ machineId: machine.id, ...capability })),
        ),
      });
      await db.shippingLeadTime.createMany({
        data: Object.entries(shippingDays).flatMap(([siteId, byDestination]) =>
          Object.entries(byDestination).map(([destination, days]) => ({
            siteId,
            destination,
            days,
          })),
        ),
      });
      await db.order.createMany({
        data: orders.map(({ daysUntilDeadline, ...order }) => ({
          ...order,
          deadline: new Date(now.getTime() + daysUntilDeadline * DAY_MS),
          createdAt: now,
        })),
      });
      await db.command.createMany({
        data: machines.map((machine) => ({
          machineId: machine.id,
          type: 'RESET' as const,
          payload: {},
          createdAt: now,
        })),
      });
    },
  };
}
