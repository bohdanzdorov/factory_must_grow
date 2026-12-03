import type { DbClient } from '../config/prisma.js';
import type { Prisma, Site, SiteStatus } from '../generated/prisma/client.js';
import { ACTIVE_JOB_STATUSES } from './jobs.model.js';
import { machineInclude } from './machines.model.js';

const siteDetailInclude = {
  machines: { include: machineInclude, orderBy: { id: 'asc' } },
} satisfies Prisma.SiteInclude;

export type SiteDetailRecord = Prisma.SiteGetPayload<{ include: typeof siteDetailInclude }>;

// A job with its decision and order, as a site's queue and the schedule show it.
const queueJobInclude = {
  routingDecision: {
    select: {
      id: true,
      kind: true,
      status: true,
      order: { select: { id: true, partName: true, quantity: true, status: true } },
    },
  },
} satisfies Prisma.JobInclude;

export type QueueJobRecord = Prisma.JobGetPayload<{ include: typeof queueJobInclude }>;

// Each machine with its active jobs, and each job with its decision and order.
const siteQueueInclude = {
  machines: {
    include: {
      ...machineInclude,
      jobs: {
        where: { status: { in: ACTIVE_JOB_STATUSES } },
        include: queueJobInclude,
        orderBy: [{ plannedStart: 'asc' }, { id: 'asc' }],
      },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.SiteInclude;

export type SiteQueueRecord = Prisma.SiteGetPayload<{ include: typeof siteQueueInclude }>;

// Each machine with its jobs that overlap [from, to), except CANCELLED ones, plus its
// RUNNING job whatever its planned times.
function scheduleInclude(from: Date, to: Date) {
  return {
    machines: {
      include: {
        ...machineInclude,
        jobs: {
          where: {
            OR: [
              {
                status: { not: 'CANCELLED' },
                plannedStart: { lt: to },
                plannedEnd: { gt: from },
              },
              { status: 'RUNNING' },
            ],
          },
          include: queueJobInclude,
          orderBy: [{ plannedStart: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: { id: 'asc' },
    },
  } satisfies Prisma.SiteInclude;
}

export type SiteScheduleRecord = Prisma.SiteGetPayload<{
  include: ReturnType<typeof scheduleInclude>;
}>;

export function sitesModel(db: DbClient) {
  return {
    findAll(): Promise<Site[]> {
      return db.site.findMany({ orderBy: { id: 'asc' } });
    },

    findById(id: string): Promise<Site | null> {
      return db.site.findUnique({ where: { id } });
    },

    findByIdWithMachines(id: string): Promise<SiteDetailRecord | null> {
      return db.site.findUnique({ where: { id }, include: siteDetailInclude });
    },

    // The site with each machine's active jobs (PLANNED or RUNNING), earliest planned start
    // first, in one query.
    findByIdWithQueue(id: string): Promise<SiteQueueRecord | null> {
      return db.site.findUnique({ where: { id }, include: siteQueueInclude });
    },

    // Every site with each machine's jobs that overlap the window [from, to), in one query.
    // Overlapping, not contained: a job running across either edge is shown, cut by the
    // screen. CANCELLED jobs are left out: they never ran. A RUNNING job is always included:
    // it starts when its machine is free and lasts its full length from then, so it can
    // still be running after its planned end, outside a window that starts later.
    findAllWithSchedule(from: Date, to: Date): Promise<SiteScheduleRecord[]> {
      return db.site.findMany({ include: scheduleInclude(from, to), orderBy: { id: 'asc' } });
    },

    // Sets the site's status to `to` if it isn't already; returns true if it changed. The
    // site row stays locked until the transaction ends, so two status changes for the same
    // site run one after the other.
    async changeStatus(id: string, to: SiteStatus): Promise<boolean> {
      const { count } = await db.site.updateMany({
        where: { id, status: { not: to } },
        data: { status: to },
      });
      return count === 1;
    },
  };
}
