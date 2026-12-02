import { z } from 'zod';
import { OrderSchema } from './order.js';
import { JobSchema, RoutingDecisionSchema } from './routing.js';

// A job freed when its machine failed (status RELEASED), with the site of that machine.
export const ReleasedJobSchema = JobSchema.extend({
  siteId: z.string(),
});
export type ReleasedJob = z.infer<typeof ReleasedJobSchema>;

// One item of GET /api/reroutes: an order waiting for its reroute to be approved.
export const RerouteReviewSchema = z.object({
  order: OrderSchema,
  // The reroute proposal (PROPOSED, kind REROUTE) to approve or reject.
  decision: RoutingDecisionSchema,
  // The work the failure took away: the latest job of this order released by a failure.
  // Null if no approved job was released, such as when the failed machine only held an
  // unapproved proposal.
  releasedJob: ReleasedJobSchema.nullable(),
});
export type RerouteReview = z.infer<typeof RerouteReviewSchema>;
