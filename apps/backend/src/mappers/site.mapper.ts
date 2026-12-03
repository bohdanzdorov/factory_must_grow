import type { QueueJob, Schedule, Site, SiteDetail, SiteQueue } from '@factorymustgrow/shared';
import type { Site as SiteRecord } from '../generated/prisma/client.js';
import type {
  QueueJobRecord,
  SiteDetailRecord,
  SiteQueueRecord,
  SiteScheduleRecord,
} from '../models/sites.model.js';
import { toMachine } from './machine.mapper.js';

// Database record → API response.
export function toSite(record: SiteRecord): Site {
  return {
    id: record.id,
    name: record.name,
    country: record.country,
    city: record.city,
    latitude: record.latitude,
    longitude: record.longitude,
    status: record.status,
  };
}

// Database record → API response.
export function toSiteDetail(record: SiteDetailRecord): SiteDetail {
  return { ...toSite(record), machines: record.machines.map(toMachine) };
}

// Database record → API response. The database returns jobs by planned start; the RUNNING
// job moves to the front, because it is what the machine is doing now. Sorted here rather
// than in SQL, where enum values sort in declaration order (PLANNED before RUNNING).
export function toSiteQueue(record: SiteQueueRecord): SiteQueue {
  return {
    ...toSite(record),
    machines: record.machines.map((machine) => ({
      ...toMachine(machine),
      jobs: [
        ...machine.jobs.filter((job) => job.status === 'RUNNING'),
        ...machine.jobs.filter((job) => job.status !== 'RUNNING'),
      ].map(toQueueJob),
    })),
  };
}

// Database records → API response, for the window [from, to). Jobs stay in planned-start
// order: on a timeline, position shows what runs when.
export function toSchedule(records: SiteScheduleRecord[], from: Date, to: Date): Schedule {
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    sites: records.map((record) => ({
      ...toSite(record),
      machines: record.machines.map((machine) => ({
        ...toMachine(machine),
        jobs: machine.jobs.map(toQueueJob),
      })),
    })),
  };
}

function toQueueJob(record: QueueJobRecord): QueueJob {
  const { order, ...decision } = record.routingDecision;

  return {
    id: record.id,
    status: record.status,
    plannedStart: record.plannedStart.toISOString(),
    plannedEnd: record.plannedEnd.toISOString(),
    decision,
    order,
  };
}
