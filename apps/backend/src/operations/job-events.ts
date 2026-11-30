// What a machine's job events mean for the job, its order and the machine. Called by
// receiveEvent (services/ingest.service.ts) only for the newest event from the machine:
// duplicates and stale events stop before this. See "Job events" in docs/design-decisions.md.
//
// | Event         | Job is…                    | Then                                               |
// | ------------- | -------------------------- | -------------------------------------------------- |
// | JOB_STARTED   | PLANNED, approved          | job RUNNING, order IN_PRODUCTION, machine RUNNING  |
// | JOB_STARTED   | RELEASED or CANCELLED      | queue a CANCEL_JOB: the work is now elsewhere      |
// | JOB_COMPLETED | RUNNING                    | job COMPLETE, order COMPLETE, machine IDLE         |
// | JOB_COMPLETED | PLANNED, approved          | the same: its JOB_STARTED never took effect        |
// | JOB_COMPLETED | RELEASED (a late one)      | nothing: the job that counts is on another machine |
// | JOB_CANCELLED | RUNNING                    | job RELEASED, order BLOCKED to be rerouted         |
// | JOB_CANCELLED | anything else              | nothing: it only confirms the CANCEL_JOB           |
//
// Heartbeats are checked too (checkReportedJob): a RUNNING job the machine stops reporting
// for longer than a grace period is lost, and handled like JOB_CANCELLED for a running job.
//
// No lock is taken here: receiveEvent has already locked the machine's row (advanceSeq), so
// a failure of this machine, the only other thing that changes these jobs, waits for us.
//
// Nothing here throws for a surprising state. A failed event is sent again and again, and the
// machine's later events queue up behind it, so a surprise is logged and left alone instead.
import type { HeartbeatRequest } from '@factorymustgrow/shared';
import { getClock } from '../config/clock.js';
import type { Models } from '../config/database.js';
import { logger } from '../config/logger.js';
import { canChangeOrderStatus } from '../domain/order-status.js';
import type { OrderStatus } from '../generated/prisma/client.js';
import type { JobWithDecision } from '../models/jobs.model.js';

// The machine started a job.
export async function handleJobStarted(
  tx: Models,
  machineId: string,
  jobId: string | undefined,
): Promise<void> {
  const job = await findJobOnMachine(tx, machineId, jobId);
  if (!job) return;

  if (isApprovedAndPlanned(job)) {
    await markStarted(tx, job);
    return;
  }

  if (job.status === 'RELEASED' || job.status === 'CANCELLED') {
    // The work was moved to another machine, yet this one started it: stop it, or the order
    // is made twice. Failure handling usually queued a CANCEL_JOB already.
    if (!(await tx.commands.hasOpen(machineId, 'CANCEL_JOB', job.id))) {
      await tx.commands.insert({
        machineId,
        type: 'CANCEL_JOB',
        payload: { jobId: job.id },
        createdAt: getClock().now(),
      });
    }
    logger.warn({ machineId, jobId: job.id }, 'Machine started a job it no longer has; cancelling');
    return;
  }

  // RUNNING or COMPLETE: already known. PLANNED on a decision that isn't approved: the
  // dispatcher never sends one, so it is a bug elsewhere.
  if (job.status === 'PLANNED') {
    logger.error({ machineId, job }, 'Machine started a job that was never approved');
  }
}

// The machine finished a job.
export async function handleJobCompleted(
  tx: Models,
  machineId: string,
  jobId: string | undefined,
): Promise<void> {
  const job = await findJobOnMachine(tx, machineId, jobId);
  if (!job) return;

  if (isApprovedAndPlanned(job)) {
    // Its JOB_STARTED never took effect (it arrived after this event and was ignored as
    // stale). The work is done all the same, so it counts as started and then completed.
    if (!(await markStarted(tx, job))) return;
    await tx.commands.acknowledge({ machineId, type: 'START_JOB', jobId: job.id });
  } else if (job.status !== 'RUNNING') {
    // A late completion: the job was RELEASED when the machine went silent, and the work was
    // moved elsewhere. The job that counts now is the new one, so nothing changes here.
    logger.info({ machineId, jobId: job.id, status: job.status }, 'Late completion ignored');
    return;
  }

  if (!(await canMoveOrder(tx, job, 'COMPLETE'))) return;
  await tx.jobs.changeStatus(job.id, 'RUNNING', 'COMPLETE');
  await tx.orders.updateStatus(job.routingDecision.orderId, 'COMPLETE', null);
  await tx.machines.changeStatus(machineId, { from: ['RUNNING'], to: 'IDLE' });
  logger.info({ machineId, jobId: job.id }, 'Job completed');
}

// The machine stopped a job. Returns true if an order now waits to be rerouted; the caller
// then calls requestBlockedOrderRetry() once the transaction is saved.
export async function handleJobCancelled(
  tx: Models,
  machineId: string,
  jobId: string | undefined,
): Promise<boolean> {
  const job = await findJobOnMachine(tx, machineId, jobId);
  // Usually the job was already RELEASED and this only confirms our CANCEL_JOB.
  if (job?.status !== 'RUNNING') return false;

  // It stopped a job we thought was running (a reset during the job, say), so the work is
  // lost. Free it and reroute the order, as a failure does for its jobs.
  return releaseLostJob(
    tx,
    job,
    `Job ${job.id} was stopped on machine ${machineId} before it finished.`,
  );
}

// How long heartbeats may not report a RUNNING job before it counts as lost, in real
// milliseconds (converted with the clock scale). Long enough for a JOB_COMPLETED that is still
// being retried to arrive first: the simulator sends its heartbeat even while an event is
// waiting to be retried, and it retries with a backoff of up to 5 s, so 30 s is about 8 tries.
export const LOST_JOB_GRACE_REAL_MS = 30_000;

// Compares what a heartbeat reports with the job the backend thinks the machine is running.
// A machine that restarted mid-job, or lost its JOB_COMPLETED with its outbox, comes back with
// no job and never sends an event about it, so its heartbeats are the only sign. If they keep
// not reporting the job for the grace period, the job is lost: it is released and its order
// rerouted, as for JOB_CANCELLED. Returns true if an order now waits to be rerouted; the
// caller then calls requestBlockedOrderRetry() once the transaction is saved.
//
// Called by recordHeartbeat, which has already locked the machine's row, so this can't run
// at the same moment as an event from the same machine: a JOB_COMPLETED is either saved
// first (and there is no RUNNING job any more) or waits for this.
export async function checkReportedJob(
  tx: Models,
  machineId: string,
  report: HeartbeatRequest,
): Promise<boolean> {
  const machine = await tx.machines.findById(machineId);
  if (!machine) return false;
  const job = await tx.jobs.findRunningOnMachine(machineId);
  const now = getClock().now();

  // Nothing to compare, or the machine reports its job: they agree.
  if (!job || (report.state === 'RUNNING' && report.jobId === job.id)) {
    if (machine.jobMissingSince) await tx.machines.setJobMissingSince(machineId, null);
    return false;
  }

  // The first heartbeat without the job starts the grace period. One stored "in the future"
  // is from before a restart moved the clock back, so it starts again from now.
  const since = machine.jobMissingSince;
  if (!since || since > now) {
    await tx.machines.setJobMissingSince(machineId, now);
    return false;
  }
  if (now.getTime() - since.getTime() < LOST_JOB_GRACE_REAL_MS * getClock().scale) return false;

  await tx.machines.setJobMissingSince(machineId, null);
  return releaseLostJob(
    tx,
    job,
    `Machine ${machineId} stopped reporting job ${job.id} before it finished; ` +
      'the job was lost (the machine restarted, say).',
  );
}

// A RUNNING job whose work is lost: RELEASED, its order BLOCKED with `reason` until the
// blocked-order retry reroutes it, and the machine free again. Returns false, changing
// nothing, if the order can't become BLOCKED.
async function releaseLostJob(tx: Models, job: JobWithDecision, reason: string): Promise<boolean> {
  if (!(await canMoveOrder(tx, job, 'BLOCKED'))) return false;
  await tx.jobs.changeStatus(job.id, 'RUNNING', 'RELEASED');
  await tx.orders.updateStatus(job.routingDecision.orderId, 'BLOCKED', reason);
  await tx.machines.changeStatus(job.machineId, { from: ['RUNNING'], to: 'IDLE' });
  logger.warn(
    { machineId: job.machineId, jobId: job.id, reason },
    'Running job lost; its order waits to be rerouted',
  );
  return true;
}

// The job the event is about, if it is one of this machine's; null (and logged) otherwise.
async function findJobOnMachine(
  tx: Models,
  machineId: string,
  jobId: string | undefined,
): Promise<JobWithDecision | null> {
  if (jobId === undefined) return null;
  const job = await tx.jobs.findWithDecision(jobId);
  if (job?.machineId !== machineId) {
    logger.warn({ machineId, jobId }, 'Job event for a job this machine does not have; ignored');
    return null;
  }
  return job;
}

function isApprovedAndPlanned(job: JobWithDecision): boolean {
  return job.status === 'PLANNED' && job.routingDecision.status === 'APPROVED';
}

// PLANNED → RUNNING, order → IN_PRODUCTION, machine IDLE → RUNNING. Returns false, changing
// nothing, if the order can't go into production.
async function markStarted(tx: Models, job: JobWithDecision): Promise<boolean> {
  if (!(await canMoveOrder(tx, job, 'IN_PRODUCTION'))) return false;
  await tx.jobs.changeStatus(job.id, 'PLANNED', 'RUNNING');
  await tx.orders.updateStatus(job.routingDecision.orderId, 'IN_PRODUCTION', null);
  await tx.machines.changeStatus(job.machineId, { from: ['IDLE'], to: 'RUNNING' });
  logger.info({ machineId: job.machineId, jobId: job.id }, 'Job started');
  return true;
}

// Whether the job's order may move to `to` (domain/order-status.ts); logged if not.
async function canMoveOrder(tx: Models, job: JobWithDecision, to: OrderStatus): Promise<boolean> {
  const order = await tx.orders.findById(job.routingDecision.orderId);
  if (order && canChangeOrderStatus(order.status, to)) return true;

  logger.error(
    { jobId: job.id, orderId: job.routingDecision.orderId, status: order?.status, to },
    "Job event can't move its order; nothing changed",
  );
  return false;
}
