import type { DbClient } from '../config/prisma.js';
import type { MachineStatus, Prisma } from '../generated/prisma/client.js';

// Machines that are expected to be sending heartbeats.
export const WORKING_STATUSES: MachineStatus[] = ['IDLE', 'RUNNING'];

export const machineInclude = {
  capabilities: { orderBy: { capability: 'asc' } },
} satisfies Prisma.MachineInclude;

export type MachineRecord = Prisma.MachineGetPayload<{ include: typeof machineInclude }>;

// A span of simulated time, both ends included.
export interface TimeWindow {
  from: Date;
  to: Date;
}

// Last heard before `from` or after `to`. A machine never heard from matches neither: in SQL,
// comparing NULL is never true.
function lastHeartbeatOutside(window: TimeWindow): Prisma.MachineWhereInput {
  return { OR: [{ lastHeartbeatAt: { lt: window.from } }, { lastHeartbeatAt: { gt: window.to } }] };
}

export function machinesModel(db: DbClient) {
  return {
    findMany(filter: { siteId?: string }): Promise<MachineRecord[]> {
      return db.machine.findMany({
        where: { siteId: filter.siteId },
        include: machineInclude,
        orderBy: { id: 'asc' },
      });
    },

    findById(id: string): Promise<MachineRecord | null> {
      return db.machine.findUnique({ where: { id }, include: machineInclude });
    },

    async exists(id: string): Promise<boolean> {
      return (await db.machine.count({ where: { id } })) > 0;
    },

    // Reads the machine's current status and holds a shared lock on its row until the
    // transaction ends. A failure in progress on this machine (which holds the row while it
    // changes the status) makes this wait until the failure is saved, so the status read here
    // is never one that is about to change. Null if there is no such machine.
    async lockAndReadStatus(id: string): Promise<MachineStatus | null> {
      const rows = await db.$queryRaw<{ status: MachineStatus }[]>`
        SELECT status::text AS status FROM machine WHERE id = ${id} FOR SHARE
      `;
      return rows[0]?.status ?? null;
    },

    // Like lockAndReadStatus, but the lock is exclusive: two transactions doing this for the
    // same machine run one after the other, so each sees what the other saved. FOR NO KEY
    // UPDATE is the lock an UPDATE takes; it still lets other transactions add rows that
    // refer to the machine (commands, events). Null if there is no such machine.
    async lockForChangeAndReadStatus(id: string): Promise<MachineStatus | null> {
      const rows = await db.$queryRaw<{ status: MachineStatus }[]>`
        SELECT status::text AS status FROM machine WHERE id = ${id} FOR NO KEY UPDATE
      `;
      return rows[0]?.status ?? null;
    },

    // Records when the machine was last heard from; false if there is no such machine.
    async recordHeartbeat(id: string, at: Date): Promise<boolean> {
      const { count } = await db.machine.updateMany({
        where: { id },
        data: { lastHeartbeatAt: at },
      });
      return count === 1;
    },

    // Moves the machine's lastSeq up to `seq` if `seq` is higher than every event seq
    // processed so far. Returns true if it moved (the event is the newest yet), false if an
    // event with an equal or higher seq was already processed (the event is stale).
    //
    // One conditional UPDATE, not a read and then a write: the database compares and writes in
    // one step, so two events processed at the same moment can't both count as newest. When it
    // moves, the machine row stays locked until the transaction ends, so a machine's events are
    // processed one after another.
    async advanceSeq(id: string, seq: bigint): Promise<boolean> {
      const { count } = await db.machine.updateMany({
        where: { id, lastSeq: { lt: seq } },
        data: { lastSeq: seq },
      });
      return count === 1;
    },

    // Ids of working machines (IDLE or RUNNING) whose last heartbeat is outside `heardWithin`.
    // A machine never heard from (no lastHeartbeatAt) is not included.
    async findSilent(heardWithin: TimeWindow): Promise<string[]> {
      const machines = await db.machine.findMany({
        where: { status: { in: WORKING_STATUSES }, ...lastHeartbeatOutside(heardWithin) },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return machines.map((machine) => machine.id);
    },

    // Sets the machine's status to `to`, but only if it is currently one of `from`. Optional
    // extra conditions: `silentOutside` (its last heartbeat is still outside that window, as
    // for findSilent), `siteUp` (its site is UP, or with false, DOWN). Returns true if it
    // changed. The conditions are checked in the same UPDATE, so a heartbeat or status change
    // that lands at the same moment is never overwritten.
    async changeStatus(
      id: string,
      change: {
        from: MachineStatus[];
        to: MachineStatus;
        silentOutside?: TimeWindow;
        siteUp?: boolean;
      },
    ): Promise<boolean> {
      const { count } = await db.machine.updateMany({
        where: {
          id,
          status: { in: change.from },
          ...(change.silentOutside === undefined ? {} : lastHeartbeatOutside(change.silentOutside)),
          ...(change.siteUp === undefined
            ? {}
            : { site: { status: change.siteUp ? 'UP' : 'DOWN' } }),
        },
        data: { status: change.to },
      });
      return count === 1;
    },

    // Records when heartbeats started not reporting the machine's running job; null clears it.
    async setJobMissingSince(id: string, at: Date | null): Promise<void> {
      await db.machine.update({ where: { id }, data: { jobMissingSince: at } });
    },

    // Ids of the site's machines.
    async findIdsBySite(siteId: string): Promise<string[]> {
      const machines = await db.machine.findMany({
        where: { siteId },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return machines.map((machine) => machine.id);
    },
  };
}
