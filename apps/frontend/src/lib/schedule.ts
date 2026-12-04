// The schedule timeline's arithmetic: which window to show, where its hour ticks go, and
// where each job's bar goes. Pure functions on simulated milliseconds, so the components
// only draw.
import type { QueueJob } from '@factorymustgrow/shared';

const HOUR_MS = 60 * 60 * 1000;

export const SCHEDULE_RANGES = {
  '12h': { label: '12 h', hours: 12 },
  '1d': { label: '1 day', hours: 24 },
  '3d': { label: '3 days', hours: 72 },
} as const;

export type ScheduleRange = keyof typeof SCHEDULE_RANGES;

export const DEFAULT_RANGE: ScheduleRange = '1d';

export function isScheduleRange(value: string | null): value is ScheduleRange {
  return value !== null && Object.hasOwn(SCHEDULE_RANGES, value);
}

// A time window [from, to), in simulated milliseconds since the epoch.
export interface TimeWindow {
  from: number;
  to: number;
}

export function rangeMs(range: ScheduleRange): number {
  return SCHEDULE_RANGES[range].hours * HOUR_MS;
}

// The window that follows the clock: a twelfth of the range before now (2 h of a day), so
// what just finished is still visible, and on a whole hour, so the window, and with it the
// query, only moves once a simulated hour (about once a real minute at 60×).
export function followingWindow(now: number, range: ScheduleRange): TimeWindow {
  const from = Math.floor((now - rangeMs(range) / 12) / HOUR_MS) * HOUR_MS;
  return { from, to: from + rangeMs(range) };
}

export function fixedWindow(from: number, range: ScheduleRange): TimeWindow {
  return { from, to: from + rangeMs(range) };
}

// The latest instant a window may reach: the start of the year 10000. Up to here every time
// prints as an ordinary ISO timestamp (four-digit year, Z) that the backend accepts. Far
// beyond it, a Date can't hold the time at all, and printing it throws.
const LATEST_TIME = Date.UTC(10000, 0, 1);

// Whether a window starting at `start` lies wholly between 1970 and the year 10000. A start
// from a hand-edited URL that fails this is ignored, and the window follows the clock.
export function isValidWindowStart(start: number, range: ScheduleRange): boolean {
  return Number.isFinite(start) && start >= 0 && start + rangeMs(range) <= LATEST_TIME;
}

// Hours between ticks on the time axis: 6 to 8 labels, so they don't crowd each other even
// at the timeline's narrowest width.
function tickStepHours(view: TimeWindow): number {
  const hours = (view.to - view.from) / HOUR_MS;
  if (hours <= 12) return 2;
  if (hours <= 24) return 3;
  return 12;
}

// The axis ticks inside the window: whole local hours on a multiple of the step, so labels
// read 06:00, 08:00, … in the operator's own time zone, like every other time in the UI.
export function hourTicks(view: TimeWindow): number[] {
  const step = tickStepHours(view);
  const tick = new Date(view.from);
  tick.setMinutes(0, 0, 0);
  if (tick.getTime() < view.from) tick.setHours(tick.getHours() + 1);
  while (tick.getHours() % step !== 0) tick.setHours(tick.getHours() + 1);

  const ticks: number[] = [];
  while (tick.getTime() < view.to) {
    ticks.push(tick.getTime());
    tick.setHours(tick.getHours() + step);
  }
  return ticks;
}

// How far into the window a time is, as a percentage of its width (may be outside 0–100).
export function percentOf(view: TimeWindow, time: number): number {
  return ((time - view.from) / (view.to - view.from)) * 100;
}

// One job's bar: what it covers, and which lane of its machine's row it sits in.
export interface PlacedJob {
  job: QueueJob;
  start: number;
  end: number;
  lane: number;
  // A RUNNING job still going after its planned end: its bar reaches to now.
  overrun: boolean;
}

const isActive = (job: QueueJob) => job.status === 'PLANNED' || job.status === 'RUNNING';

// Places one machine's jobs in lanes, so bars never cover each other. Active jobs never
// overlap (the database forbids it), so they all fit in the top lane, except a running job
// that overran into the next one; history (COMPLETE, RELEASED) can overlap what was booked
// after it, and moves down a lane when it does. A running job's bar reaches to at least
// now, as that is when it will finish at the earliest.
export function placeJobs(
  jobs: QueueJob[],
  view: TimeWindow,
  now: number | null,
): { placed: PlacedJob[]; lanes: number } {
  const spans = jobs
    .map((job) => {
      const start = Date.parse(job.plannedStart);
      const plannedEnd = Date.parse(job.plannedEnd);
      const end = job.status === 'RUNNING' && now !== null ? Math.max(plannedEnd, now) : plannedEnd;
      return { job, start, end, overrun: end > plannedEnd };
    })
    .filter((span) => span.end > view.from && span.start < view.to)
    .sort((a, b) => Number(isActive(b.job)) - Number(isActive(a.job)) || a.start - b.start);

  const lanes: { start: number; end: number }[][] = [];
  const placed = spans.map((span) => {
    let lane = lanes.findIndex((taken) =>
      taken.every((other) => other.end <= span.start || other.start >= span.end),
    );
    if (lane === -1) {
      lane = lanes.length;
      lanes.push([]);
    }
    lanes[lane]?.push(span);
    return { ...span, lane };
  });

  return { placed, lanes: Math.max(1, lanes.length) };
}
