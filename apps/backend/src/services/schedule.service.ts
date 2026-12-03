// The schedule timeline: what every machine runs, ran and has planned in a time window.
// See "Schedule timeline" in docs/design-decisions.md.
import type { Schedule, ScheduleQuery } from '@factorymustgrow/shared';
import { db } from '../config/database.js';
import { toSchedule } from '../mappers/site.mapper.js';

export async function getSchedule(query: ScheduleQuery): Promise<Schedule> {
  const from = new Date(query.from);
  const to = new Date(query.to);

  return toSchedule(await db.sites.findAllWithSchedule(from, to), from, to);
}
