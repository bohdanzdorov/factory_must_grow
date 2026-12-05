// What machines send: heartbeats (answered with their pending commands) and events.
// See "Ingest API" in docs/design-decisions.md.
import type {
  CommandType,
  HeartbeatRequest,
  HeartbeatResponse,
  MachineCommand,
  MachineEventRequest,
  MachineEventResponse,
  MachineEventType,
} from '@factorymustgrow/shared';
import { getClock } from '../config/clock.js';
import { inBookingTransaction, transaction, type Models } from '../config/database.js';
import { logger } from '../config/logger.js';
import { HttpError } from '../errors/http-error.js';
import { toClockState } from '../mappers/clock.mapper.js';
import { toMachineCommand } from '../mappers/command.mapper.js';
import { requestBlockedOrderRetry } from '../operations/blocked-orders.js';
import {
  checkReportedJob,
  handleJobCancelled,
  handleJobCompleted,
  handleJobStarted,
} from '../operations/job-events.js';
import { handleMachineFailure } from '../operations/machine-failure.js';
import { handleMachineRecovery } from '../operations/machine-recovery.js';

// The command each event confirms. Job commands are matched by their jobId too.
const CONFIRMS: Record<MachineEventType, CommandType | null> = {
  JOB_STARTED: 'START_JOB',
  JOB_CANCELLED: 'CANCEL_JOB',
  MACHINE_FAILURE: 'FAIL',
  MACHINE_RESET: 'RESET',
  JOB_COMPLETED: null,
};
const JOB_COMMANDS: CommandType[] = ['START_JOB', 'CANCEL_JOB'];

// Records the heartbeat and returns the machine's unconfirmed commands, oldest first, with the
// clock.
// Commands are sent on every heartbeat until their event arrives, so a lost response loses
// nothing. A heartbeat changes things in two cases only:
// - it ends OFFLINE (operations/machine-recovery.ts): OFFLINE means we stopped hearing from
//   the machine, so hearing from it again is what ends it;
// - it keeps not reporting a job the backend thinks is running here, for longer than a grace
//   period: the job was lost, and its order is rerouted (operations/job-events.ts).
// Every other status change comes from events.
export async function recordHeartbeat(
  machineId: string,
  report: HeartbeatRequest,
): Promise<HeartbeatResponse> {
  const { response, retryBlocked } = await transaction(async (tx) => {
    // Also locks the machine's row until the end, so the machine's events wait for this.
    const found = await tx.machines.recordHeartbeat(machineId, getClock().now());
    if (!found) {
      throw new HttpError(404, `Machine not found: ${machineId}`);
    }

    const back = await handleMachineRecovery(tx, machineId, {
      type: 'HEARTBEAT',
      reported: report.state,
    });
    const lostJob = await checkReportedJob(tx, machineId, report);

    const commands: MachineCommand[] = [];
    const newlyDelivered: string[] = [];

    for (const record of await tx.commands.findOpen(machineId)) {
      const command = toMachineCommand(record);
      if (!command) {
        // A 500 would block every heartbeat from this machine, which would then look offline.
        // Commands are checked when created, so this only catches a bug.
        logger.error({ commandId: record.id, machineId }, 'Stored command is invalid; not sent');
        continue;
      }
      commands.push(command);
      if (record.status === 'PENDING') newlyDelivered.push(record.id);
    }

    await tx.commands.markDelivered(newlyDelivered);

    return {
      response: { commands, clock: toClockState(getClock()) },
      retryBlocked: back || lostJob,
    };
  });

  // A machine back online may make room for blocked orders, and a lost job's order waits for
  // a new machine. Retried in the background, after this is saved, so the heartbeat stays fast.
  if (retryBlocked) requestBlockedOrderRetry();
  return response;
}

// Stores the event once, acknowledges the command it confirms, and, if it is the newest event
// from the machine so far, applies what it means: job events move the job, its order and the
// machine on (operations/job-events.ts), MACHINE_FAILURE marks the machine ERROR, and
// MACHINE_RESET brings it back.
export async function receiveEvent(
  machineId: string,
  event: MachineEventRequest,
): Promise<MachineEventResponse> {
  // A failure locks the machine and then its orders, while routing locks an order and then a
  // machine. At the same moment, the two can deadlock: run again if they do.
  const { response, retryBlocked } = await inBookingTransaction(
    async (tx) => {
      if (!(await tx.machines.exists(machineId))) {
        throw new HttpError(404, `Machine not found: ${machineId}`);
      }

      // 1. Is this the newest event from this machine? If so, lastSeq moves up to its seq.
      //    A duplicate always counts as not newest (its original already moved lastSeq to at
      //    least this seq), so this changes nothing for a duplicate.
      const newest = await tx.machines.advanceSeq(machineId, BigInt(event.seq));

      // 2. Store it, flagged stale if a newer event came first.
      const stored = await tx.machineEvents.insertIfNew({
        machineId,
        eventId: event.eventId,
        seq: BigInt(event.seq),
        type: event.type,
        payload: event.payload,
        receivedAt: getClock().now(),
        stale: !newest,
      });
      if (!stored) {
        // Already processed when it first arrived; doing it again would apply it twice.
        return done('DUPLICATE');
      }

      // 3. The event is a receipt for its command. That stays true whatever order events
      //    arrive in, so a stale event acknowledges its command too.
      await acknowledgeConfirmedCommand(tx, machineId, event);

      // 4. The event is also news about the machine. A stale event's news is out of date, and
      //    applying it would overwrite newer state (rule 7), so it stops here.
      if (!newest) {
        return done('STALE');
      }

      // 5. Apply the event's news.
      const { jobId } = event.payload;
      if (event.type === 'JOB_STARTED') {
        // The job is in production, and so is its order.
        await handleJobStarted(tx, machineId, jobId);
        return done('STORED');
      }
      if (event.type === 'JOB_COMPLETED') {
        // The job and its order are done, and the machine is free for its next job.
        await handleJobCompleted(tx, machineId, jobId);
        return done('STORED');
      }
      if (event.type === 'JOB_CANCELLED') {
        // Usually confirms our CANCEL_JOB; a job that was still running gets rerouted.
        return done('STORED', await handleJobCancelled(tx, machineId, jobId));
      }
      if (event.type === 'MACHINE_FAILURE') {
        // Marks the machine ERROR and frees its work; its orders wait to be rerouted.
        return done('STORED', await handleMachineFailure(tx, machineId, { type: 'REPORTED' }));
      }
      // MACHINE_RESET, the only type left: brings a broken machine back.
      return done('STORED', await handleMachineRecovery(tx, machineId, { type: 'RESET' }));
    },
    { machineId, eventId: event.eventId },
  );

  // A failure or a stopped job leaves orders waiting for a new machine, and a reset may make
  // room for blocked orders: they are rerouted in the background, after this is saved.
  if (retryBlocked) requestBlockedOrderRetry();
  return response;
}

function done(result: MachineEventResponse['result'], retryBlocked = false) {
  return { response: { result }, retryBlocked };
}

// Marks the command this event confirms as ACKED; see CONFIRMS.
async function acknowledgeConfirmedCommand(
  tx: Models,
  machineId: string,
  event: MachineEventRequest,
): Promise<void> {
  const type = CONFIRMS[event.type];

  // JOB_COMPLETED: no command asks a job to finish.
  if (type === null) return;

  // FAIL and RESET are about the whole machine: every open one is confirmed.
  if (!JOB_COMMANDS.includes(type)) {
    await tx.commands.acknowledge({ machineId, type });
    return;
  }

  // START_JOB and CANCEL_JOB are about one job: only the one for this job is confirmed.
  // A job event that doesn't say which job confirms nothing, rather than every job command.
  const { jobId } = event.payload;
  if (jobId === undefined) return;

  await tx.commands.acknowledge({ machineId, type, jobId });
}
