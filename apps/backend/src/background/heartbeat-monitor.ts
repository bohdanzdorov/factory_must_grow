// Finds machines that stopped sending heartbeats and marks them OFFLINE.
// Runs every few real seconds in the background (see index.ts); tests call it directly.
import { getClock, heartbeatTimeoutMs } from '../config/clock.js';
import { db, inBookingTransaction } from '../config/database.js';
import { requestBlockedOrderRetry } from '../operations/blocked-orders.js';
import { handleMachineFailure } from '../operations/machine-failure.js';

// How often the check runs, in real milliseconds.
export const HEARTBEAT_CHECK_INTERVAL_MS = 2_000;

// Marks every working machine that has been silent longer than the timeout as OFFLINE.
// Returns the ids of the machines it marked.
//
// "Silent" means the last heartbeat is more than one timeout away from now, in either
// direction. Before now is the usual case. After now happens when the backend restarted: its
// clock starts again at the real time, usually far behind where it was, so a heartbeat
// recorded before the restart looks like it is in the future. Without this, a machine that
// died before the restart would look alive until the clock caught up. The timeout on that side
// too keeps a heartbeat that lands while this check is running (a little after `now`) from
// counting as one from the future.
export async function markSilentMachinesOffline(): Promise<string[]> {
  const now = getClock().now().getTime();
  const timeout = heartbeatTimeoutMs();
  const heardWithin = { from: new Date(now - timeout), to: new Date(now + timeout) };
  const marked: string[] = [];

  // One transaction per machine: one machine's failure handling can't hold up or undo
  // another's.
  for (const machineId of await db.machines.findSilent(heardWithin)) {
    const changed = await inBookingTransaction(
      (tx) => handleMachineFailure(tx, machineId, { type: 'SILENT', heardWithin }),
      { machineId },
    );
    if (changed) marked.push(machineId);
  }

  // Their orders wait for a new machine; they are rerouted in the background.
  if (marked.length > 0) requestBlockedOrderRetry();

  return marked;
}
