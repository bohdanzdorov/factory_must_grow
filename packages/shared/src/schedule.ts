import { z } from 'zod';
import { MachineSchema } from './machine.js';
import { QueueJobSchema, SiteSchema } from './site.js';

// The longest window GET /api/schedule returns, so one request can't read the whole history.
export const SCHEDULE_MAX_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

// Query of GET /api/schedule: the time window to show, in simulated time.
export const ScheduleQuerySchema = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
  })
  .refine(({ from, to }) => Date.parse(to) > Date.parse(from), {
    path: ['to'],
    message: 'Must be after from',
  })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= SCHEDULE_MAX_DAYS * DAY_MS, {
    path: ['to'],
    message: `Must be at most ${String(SCHEDULE_MAX_DAYS)} days after from`,
  });
export type ScheduleQuery = z.infer<typeof ScheduleQuerySchema>;

// Response of GET /api/schedule: every site and machine, each machine with its jobs that
// overlap the window, by planned start. Unlike a site's queue, finished (COMPLETE) and freed
// (RELEASED) jobs are included, as history; CANCELLED ones, which never ran, are not. A
// RUNNING job is always included, even if it runs past its planned end and outside the window.
export const ScheduleSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  sites: z.array(
    SiteSchema.extend({
      machines: z.array(MachineSchema.extend({ jobs: z.array(QueueJobSchema) })),
    }),
  ),
});
export type Schedule = z.infer<typeof ScheduleSchema>;
