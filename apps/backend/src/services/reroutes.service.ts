// The reroutes waiting for an operator (rule 8): each order whose machine failed and that now
// has a reroute proposal, shown with the work the failure took away.
import type { RerouteReview } from '@factorymustgrow/shared';
import { db } from '../config/database.js';
import { toRerouteReview } from '../mappers/reroute.mapper.js';
import type { RoutingDecisionRecord } from '../models/routing-decisions.model.js';

type DecisionJob = RoutingDecisionRecord['jobs'][number];

// Every REROUTE_PENDING order with its reroute proposal and its released job. The proposal
// that expires first comes first: the one whose booked job starts soonest.
//
// Orders and decisions are read in two queries, so an order approved or rejected in between
// may have no proposal any more; it is left out, as it no longer needs review.
export async function listReroutes(): Promise<RerouteReview[]> {
  const orders = await db.orders.findMany({ status: 'REROUTE_PENDING' });
  if (orders.length === 0) return [];

  const decisions = await db.routingDecisions.findByOrderIds(orders.map((order) => order.id));
  const decisionsByOrder = new Map<string, RoutingDecisionRecord[]>();
  for (const decision of decisions) {
    decisionsByOrder.set(decision.orderId, [
      ...(decisionsByOrder.get(decision.orderId) ?? []),
      decision,
    ]);
  }

  const reviews = orders.flatMap((order) => {
    const orderDecisions = decisionsByOrder.get(order.id) ?? [];
    const proposal = findOpenProposal(orderDecisions);
    if (!proposal) return [];
    return [
      {
        review: toRerouteReview(order, proposal, findReleasedJob(orderDecisions, proposal)),
        startsAt: bookedStart(proposal),
      },
    ];
  });

  return reviews
    .sort(
      (a, b) => a.startsAt - b.startsAt || a.review.order.id.localeCompare(b.review.order.id, 'en'),
    )
    .map(({ review }) => review);
}

// The order's proposal waiting for approval: PROPOSED, and replaced by no other decision.
function findOpenProposal(decisions: RoutingDecisionRecord[]): RoutingDecisionRecord | null {
  const replacedIds = new Set(decisions.map((decision) => decision.supersedesId));
  return (
    decisions.find((decision) => decision.status === 'PROPOSED' && !replacedIds.has(decision.id)) ??
    null
  );
}

// The work the failure took away: the nearest RELEASED job going back along the chain of
// decisions this one replaces (supersedesId). Usually one step back, the approved decision
// whose machine failed. It is further back if a reroute found no machine at first, or if an
// earlier reroute's proposed machine failed too before anyone approved it. Null if there is
// none: the failure only replaced a proposal nobody had approved.
function findReleasedJob(
  decisions: RoutingDecisionRecord[],
  from: RoutingDecisionRecord,
): DecisionJob | null {
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  const visited = new Set<string>([from.id]);

  let current = from.supersedesId ? byId.get(from.supersedesId) : undefined;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const released = current.jobs.find((job) => job.status === 'RELEASED');
    if (released) return released;
    current = current.supersedesId ? byId.get(current.supersedesId) : undefined;
  }

  return null;
}

// When the proposal's booked job starts, in milliseconds; a proposal without one goes last.
function bookedStart(decision: RoutingDecisionRecord): number {
  const job = decision.jobs.find((candidate) => candidate.status === 'PLANNED');
  return job ? job.plannedStart.getTime() : Number.POSITIVE_INFINITY;
}
