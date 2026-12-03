import { z } from 'zod';
import {
  JobStatusSchema,
  MachineEventTypeSchema,
  OrderStatusSchema,
  RoutingDecisionKindSchema,
  RoutingDecisionStatusSchema,
  SiteStatusSchema,
} from './enums.js';
import { MachineSchema } from './machine.js';

export const SiteSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  city: z.string(),
  // Where the site's marker goes on the network map, in degrees.
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  status: SiteStatusSchema,
});
export type Site = z.infer<typeof SiteSchema>;

export const SiteDetailSchema = SiteSchema.extend({
  machines: z.array(MachineSchema),
});
export type SiteDetail = z.infer<typeof SiteDetailSchema>;

// One job on a machine, with its decision and its order: an active job (PLANNED or RUNNING)
// in a site's queue, or any job but a CANCELLED one in the schedule (schedule.ts).
// A PLANNED job may belong to a proposal nobody has approved yet: see decision.status.
export const QueueJobSchema = z.object({
  id: z.string(),
  status: JobStatusSchema,
  plannedStart: z.iso.datetime(),
  plannedEnd: z.iso.datetime(),
  decision: z.object({
    id: z.string(),
    kind: RoutingDecisionKindSchema,
    status: RoutingDecisionStatusSchema,
  }),
  order: z.object({
    id: z.string(),
    partName: z.string(),
    quantity: z.number().int(),
    status: OrderStatusSchema,
  }),
});
export type QueueJob = z.infer<typeof QueueJobSchema>;

// Response of GET /api/sites/:id/queue: the site, and each machine with its active jobs,
// RUNNING first, then PLANNED by planned start.
export const SiteQueueSchema = SiteSchema.extend({
  machines: z.array(MachineSchema.extend({ jobs: z.array(QueueJobSchema) })),
});
export type SiteQueue = z.infer<typeof SiteQueueSchema>;

// Body of POST /api/sites/:id/status: an operator takes a whole site down, or brings it back.
export const UpdateSiteStatusSchema = z.object({
  status: SiteStatusSchema,
});
export type UpdateSiteStatus = z.infer<typeof UpdateSiteStatusSchema>;

// One stored machine event, for the event log of GET /api/sites/:id/events. Duplicates are
// never stored, so they never appear here; stale events do, marked as such.
export const SiteEventSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  type: MachineEventTypeSchema,
  // A string, because it is a BigInt in the database and JSON has no BigInt.
  seq: z.string(),
  // The job the event is about, if any.
  jobId: z.string().nullable(),
  receivedAt: z.iso.datetime(),
  // A newer event from the same machine was processed first, so this one changed nothing.
  stale: z.boolean(),
});
export type SiteEvent = z.infer<typeof SiteEventSchema>;

export const ListSiteEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListSiteEventsQuery = z.infer<typeof ListSiteEventsQuerySchema>;
