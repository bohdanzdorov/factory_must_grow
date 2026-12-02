import type { ReleasedJob, RerouteReview } from '@factorymustgrow/shared';
import type { Order } from '../generated/prisma/client.js';
import type { RoutingDecisionRecord } from '../models/routing-decisions.model.js';
import { toOrder } from './order.mapper.js';
import { toJob, toRoutingDecision } from './routing-decision.mapper.js';

type DecisionJob = RoutingDecisionRecord['jobs'][number];

export function toReleasedJob(record: DecisionJob): ReleasedJob {
  return { ...toJob(record), siteId: record.machine.siteId };
}

export function toRerouteReview(
  order: Order,
  decision: RoutingDecisionRecord,
  releasedJob: DecisionJob | null,
): RerouteReview {
  return {
    order: toOrder(order),
    decision: toRoutingDecision(decision),
    releasedJob: releasedJob ? toReleasedJob(releasedJob) : null,
  };
}
