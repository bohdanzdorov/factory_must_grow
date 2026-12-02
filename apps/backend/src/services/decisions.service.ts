// Approving and rejecting routing proposals, both first proposals and reroutes (rule 8), and
// approving another viable candidate instead of the proposed machine.
// Every change is checked against the state machine in domain/order-status.ts.
import type {
  ApproveAlternativeInput,
  OrderDecisionResult,
  RejectDecisionInput,
} from '@factorymustgrow/shared';
import { getClock } from '../config/clock.js';
import { transaction, type Models } from '../config/database.js';
import { canChangeDecisionStatus, canChangeOrderStatus } from '../domain/order-status.js';
import { explainOperatorChoice } from '../domain/routing.js';
import { isDeadlockOrWriteConflict, isJobOverlapError } from '../errors/database-errors.js';
import { HttpError } from '../errors/http-error.js';
import type { Order, OrderStatus, RoutingDecisionStatus } from '../generated/prisma/client.js';
import { toOrder } from '../mappers/order.mapper.js';
import { toCopiedCandidates, toRoutingDecision } from '../mappers/routing-decision.mapper.js';
import type { RoutingDecisionRecord } from '../models/routing-decisions.model.js';
import { expireProposal, isOverdue } from '../operations/expire-proposal.js';

// What a transaction below ended with. "expired" is not thrown as an error inside the
// transaction, because that would roll back the expiry it just saved.
type Outcome = { kind: 'done'; result: OrderDecisionResult } | { kind: 'expired' };

export async function approveDecision(decisionId: string): Promise<OrderDecisionResult> {
  const outcome = await transaction(async (tx): Promise<Outcome> => {
    const { decision, order } = await lockDecisionAndOrder(tx, decisionId);

    // Approving twice (a double-click, a retried request) is harmless: return the result.
    if (decision.status === 'APPROVED') return done(decision, order);
    requireProposed(decision, 'approved');

    // Too late: the job would already have had to start. Expire it instead. The dispatcher
    // expires overdue proposals on its own too; both hold the order's lock, so only one does.
    if (isOverdue(decision, getClock().now())) {
      await expireProposal(tx, decision, order);
      return { kind: 'expired' };
    }

    // Approving must never confirm work with no slot, or on a machine that broke since.
    await requireBookedOnAvailableMachine(tx, decision);

    await changeDecisionStatus(tx, decision, 'APPROVED');
    const approvedOrder = await changeOrderStatus(tx, order, 'APPROVED');

    return done(await reload(tx, decisionId), approvedOrder);
  });

  if (outcome.kind === 'expired') throw expiredError();

  return outcome.result;
}

// Approves another viable candidate of a proposal instead of the machine routing proposed,
// for first proposals and reroutes alike. Saved as a new APPROVED decision that replaces the
// proposal (supersedesId), with the same candidates; the proposal becomes SUPERSEDED and keeps
// its own explanation, so the history shows both what routing proposed and what the operator
// chose (rule 4). See "Approving another candidate" in docs/design-decisions.md.
//
// Only the proposed machine held a booking. The candidate's times are a snapshot of what was
// free when routing ran, so its slot may have been taken since: then nothing changes and the
// operator gets 409.
export async function approveAlternative(
  decisionId: string,
  input: ApproveAlternativeInput,
): Promise<OrderDecisionResult> {
  let outcome: Outcome;
  try {
    outcome = await transaction(async (tx): Promise<Outcome> => {
      const { decision, order } = await lockDecisionAndOrder(tx, decisionId);
      const now = getClock().now();

      // Choosing the same machine twice (a double-click, a retried request) is harmless:
      // return the decision the first request made.
      if (decision.status === 'SUPERSEDED') {
        const replacement = await tx.routingDecisions.findReplacement(decision.id);
        if (replacement?.status === 'APPROVED' && replacement.chosenMachineId === input.machineId) {
          return done(replacement, order);
        }
      }
      requireProposed(decision, 'approved');

      const candidate = requireViableAlternative(decision, input.machineId);

      // The proposal is too late to approve at all: expire it, as approving it would.
      if (isOverdue(decision, now)) {
        await expireProposal(tx, decision, order);
        return { kind: 'expired' };
      }

      const { earliestStart, finishAt } = candidate;
      if (!earliestStart || !finishAt) {
        throw new Error(`Viable candidate ${candidate.machineId} of ${decision.id} has no slot`);
      }
      if (earliestStart <= now) {
        throw new HttpError(
          409,
          `The slot on ${candidate.machineId} has already started, so it can't be approved. ` +
            'Approve the proposal, choose another machine, or reject it and route the order again.',
        );
      }

      // Lock the machine before checking it, as routing does: a failure on it at the same
      // moment finishes first, and this then sees it ERROR or OFFLINE.
      await tx.machines.lockAndReadStatus(candidate.machineId);
      await requireCanTakeWork(tx, candidate.machineId, {
        consequence: "it can't take this order",
        advice: 'Approve the proposal, choose another machine, or reject it and route again.',
      });

      // Replace the proposal and free its slot.
      await changeDecisionStatus(tx, decision, 'SUPERSEDED');
      await tx.jobs.changeStatusForDecision(decision.id, 'PLANNED', 'CANCELLED');

      const chosen = await tx.routingDecisions.insert({
        orderId: order.id,
        kind: decision.kind,
        status: 'APPROVED',
        chosenMachineId: candidate.machineId,
        explanation: explainOperatorChoice(
          {
            machineId: candidate.machineId,
            siteId: candidate.machine.siteId,
            rank: candidate.rank,
            earliestStart,
            finishAt,
            arrivalAt: candidate.arrivalAt,
            slackMinutes: candidate.slackMinutes?.toNumber() ?? null,
          },
          decision.chosenMachineId ?? 'machine',
        ),
        supersedesId: decision.id,
        createdAt: now,
        candidates: toCopiedCandidates(decision),
      });
      // Fails with a job_no_overlap error if another order took this slot since routing ran;
      // the whole transaction then rolls back.
      await tx.jobs.insert({
        routingDecisionId: chosen.id,
        machineId: candidate.machineId,
        plannedStart: earliestStart,
        plannedEnd: finishAt,
      });
      const approvedOrder = await changeOrderStatus(tx, order, 'APPROVED');

      return done(await reload(tx, chosen.id), approvedOrder);
    });
  } catch (err) {
    if (isJobOverlapError(err)) {
      throw new HttpError(
        409,
        `The slot on ${input.machineId} was taken by another order after routing ran. ` +
          'Approve the proposal, choose another machine, or reject it and route again.',
      );
    }
    if (isDeadlockOrWriteConflict(err)) {
      throw new HttpError(
        409,
        'Another request changed the same machines at the same moment. Try again.',
      );
    }
    throw err;
  }

  if (outcome.kind === 'expired') throw expiredError();

  return outcome.result;
}

export async function rejectDecision(
  decisionId: string,
  input: RejectDecisionInput,
): Promise<OrderDecisionResult> {
  const outcome = await transaction(async (tx): Promise<Outcome> => {
    const { decision, order } = await lockDecisionAndOrder(tx, decisionId);

    // Rejecting twice is harmless; the first reason is kept.
    if (decision.status === 'REJECTED') return done(decision, order);
    requireProposed(decision, 'rejected');

    await changeDecisionStatus(tx, decision, 'REJECTED', input.reason);
    // Frees the slot straight away. Routing this order again skips the rejected machine.
    await tx.jobs.changeStatusForDecision(decisionId, 'PLANNED', 'CANCELLED');
    const draftOrder = await changeOrderStatus(tx, order, 'DRAFT');

    return done(await reload(tx, decisionId), draftOrder);
  });

  if (outcome.kind === 'expired') {
    throw new Error('Rejecting a decision never expires it');
  }

  return outcome.result;
}

// Loads the decision, then locks its order, so approve, reject, routing and failure
// handling on the same order run one at a time. Both are read again after the lock,
// because another request may have changed them while this one waited.
async function lockDecisionAndOrder(
  tx: Models,
  decisionId: string,
): Promise<{ decision: RoutingDecisionRecord; order: Order }> {
  const found = await tx.routingDecisions.findById(decisionId);
  if (!found) {
    throw new HttpError(404, `Decision not found: ${decisionId}`);
  }

  await tx.orders.lockById(found.orderId);

  const decision = await reload(tx, decisionId);
  const order = await tx.orders.findById(found.orderId);
  if (!order) {
    throw new Error(`Order ${found.orderId} of decision ${decisionId} does not exist`);
  }

  return { decision, order };
}

function requireProposed(decision: RoutingDecisionRecord, action: string): void {
  if (decision.status !== 'PROPOSED') {
    throw new HttpError(
      409,
      `Decision ${decision.id} is ${decision.status}; only PROPOSED decisions can be ${action}.`,
    );
  }
}

// The proposal must still hold a booked slot (rule 8: no approved order without one), and its
// machine and site must still be able to take work (rule 3). The machine may have failed after
// routing; the operator then rejects the proposal and routes the order again.
async function requireBookedOnAvailableMachine(
  tx: Models,
  decision: RoutingDecisionRecord,
): Promise<void> {
  const job = decision.jobs.find((candidate) => candidate.status === 'PLANNED');
  if (!job) {
    throw new HttpError(
      409,
      `Decision ${decision.id} has no booked slot; reject it and route the order again.`,
    );
  }

  await requireCanTakeWork(tx, job.machineId, {
    consequence: "this proposal can't be approved",
    advice: 'Reject it and route the order again.',
  });
}

// The candidate the operator chose instead of the proposed machine: it must be one routing
// found viable (it has a rank), and not the proposed machine itself.
function requireViableAlternative(
  decision: RoutingDecisionRecord,
  machineId: string,
): RoutingDecisionRecord['candidates'][number] {
  if (machineId === decision.chosenMachineId) {
    throw new HttpError(
      400,
      `${machineId} is already the proposed machine; approve the proposal instead.`,
    );
  }

  const candidate = decision.candidates.find((option) => option.machineId === machineId);
  if (!candidate) {
    throw new HttpError(400, `${machineId} is not a candidate of decision ${decision.id}.`);
  }
  if (candidate.rank === null) {
    throw new HttpError(
      400,
      `${machineId} was ruled out by routing (${String(candidate.rejectionReason)}), ` +
        "so it can't be chosen.",
    );
  }

  return candidate;
}

// Rule 3: a machine in ERROR or OFFLINE, or on a site that is DOWN, takes no new work. A
// RUNNING machine is fine: it is only busy with other work. The message says what this means
// for the action and what the operator can do instead.
async function requireCanTakeWork(
  tx: Models,
  machineId: string,
  refusal: { consequence: string; advice: string },
): Promise<void> {
  const machine = await tx.machines.findById(machineId);
  const site = machine ? await tx.sites.findById(machine.siteId) : null;
  if (!machine || !site) {
    throw new Error(`Machine ${machineId} or its site does not exist`);
  }

  if (machine.status === 'ERROR' || machine.status === 'OFFLINE') {
    throw new HttpError(
      409,
      `Machine ${machine.id} is ${machine.status}, so ${refusal.consequence}. ${refusal.advice}`,
    );
  }
  if (site.status !== 'UP') {
    throw new HttpError(
      409,
      `Site ${site.id} is ${site.status}, so ${refusal.consequence}. ${refusal.advice}`,
    );
  }
}

function expiredError(): HttpError {
  return new HttpError(
    409,
    'This proposal has expired because its planned start has passed. ' +
      'The order is back in DRAFT; route it again.',
  );
}

async function changeDecisionStatus(
  tx: Models,
  decision: RoutingDecisionRecord,
  to: RoutingDecisionStatus,
  rejectionNote: string | null = null,
): Promise<void> {
  if (!canChangeDecisionStatus(decision.status, to)) {
    throw new HttpError(
      409,
      `Decision ${decision.id} cannot change from ${decision.status} to ${to}.`,
    );
  }

  // Changes only if the status is still what we read; the order lock makes this the normal case.
  if (!(await tx.routingDecisions.changeStatus(decision.id, decision.status, to, rejectionNote))) {
    throw new HttpError(409, `Decision ${decision.id} was changed by another request. Try again.`);
  }
}

async function changeOrderStatus(tx: Models, order: Order, to: OrderStatus): Promise<Order> {
  if (!canChangeOrderStatus(order.status, to)) {
    throw new HttpError(409, `Order ${order.id} is ${order.status} and cannot become ${to}.`);
  }

  return tx.orders.updateStatus(order.id, to, null);
}

async function reload(tx: Models, decisionId: string): Promise<RoutingDecisionRecord> {
  const decision = await tx.routingDecisions.findById(decisionId);
  if (!decision) {
    throw new HttpError(404, `Decision not found: ${decisionId}`);
  }
  return decision;
}

function done(decision: RoutingDecisionRecord, order: Order): Outcome {
  return { kind: 'done', result: { order: toOrder(order), decision: toRoutingDecision(decision) } };
}
