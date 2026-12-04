// The schedule timeline: one row per machine, grouped by site, with a bar per job across the
// window, hour ticks along the top and a line at now. Plain CSS: every bar is positioned by
// percentages of the window, so the timeline stretches with the page.
import type { Schedule } from '@factorymustgrow/shared';
import { hourTicks, percentOf, placeJobs, type TimeWindow } from '../../lib/schedule';
import { MachineStatusBadge, SiteStatusBadge } from '../network/StatusBadges';
import { JobBar, LANE_HEIGHT_PX } from './JobBar';

// The label column and the track column, the same in every row so the tracks line up.
const ROW_GRID = 'grid grid-cols-[12.5rem_1fr]';

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
// Short, such as 3 AM or 15, so neighbouring labels never touch.
const hourFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });

export function ScheduleTimeline({ schedule, now }: { schedule: Schedule; now: number | null }) {
  // Positions come from the window the data was read for, not the one being asked for, so
  // the previous window's data stays correct while the next one loads.
  const view: TimeWindow = { from: Date.parse(schedule.from), to: Date.parse(schedule.to) };
  const ticks = hourTicks(view);
  const nowPercent = now === null ? null : percentOf(view, now);
  const showNow = nowPercent !== null && nowPercent >= 0 && nowPercent <= 100;

  // Hour lines and the now line, drawn behind the bars of every track.
  const guides = (
    <>
      {ticks.map((tick) => (
        <div
          key={tick}
          aria-hidden
          className={`absolute inset-y-0 w-px ${new Date(tick).getHours() === 0 ? 'bg-slate-300' : 'bg-slate-100'}`}
          style={{ left: `${String(percentOf(view, tick))}%` }}
        />
      ))}
      {showNow && (
        <div
          aria-hidden
          className="absolute inset-y-0 z-20 w-0.5 bg-red-500"
          style={{ left: `${String(nowPercent)}%` }}
        />
      )}
    </>
  );

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <div className="min-w-[52rem]">
        <div className={`${ROW_GRID} border-b border-slate-200 text-xs text-slate-500`}>
          <div className="px-3 py-2 font-medium uppercase">Machine</div>
          <div className="relative h-8 overflow-hidden">
            {ticks.map((tick) => {
              const midnight = new Date(tick).getHours() === 0;
              return (
                <span
                  key={tick}
                  className={`absolute top-0 flex h-full items-center border-l pl-1 tabular-nums ${
                    midnight ? 'border-slate-300 font-semibold text-slate-700' : 'border-slate-200'
                  }`}
                  style={{ left: `${String(percentOf(view, tick))}%` }}
                >
                  {midnight ? dayFormat.format(tick) : hourFormat.format(tick)}
                </span>
              );
            })}
            {showNow && (
              <span
                aria-hidden
                className="absolute top-0 z-20 h-full w-0.5 bg-red-500"
                style={{ left: `${String(nowPercent)}%` }}
              />
            )}
          </div>
        </div>

        {schedule.sites.map((site) => (
          <section key={site.id} aria-label={`Site ${site.name}`}>
            <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
              <span className="font-semibold">{site.name}</span>
              <span className="text-slate-500">{site.id}</span>
              <SiteStatusBadge status={site.status} />
            </div>

            {site.machines.length === 0 && (
              <p className="border-b border-slate-100 px-3 py-2 text-sm text-slate-500">
                This site has no machines.
              </p>
            )}

            {site.machines.map((machine) => {
              const { placed, lanes } = placeJobs(machine.jobs, view, now);
              const unavailable =
                site.status === 'DOWN' ||
                machine.status === 'ERROR' ||
                machine.status === 'OFFLINE';
              return (
                <div key={machine.id} className={`${ROW_GRID} border-b border-slate-100`}>
                  <div className="min-w-0 space-y-0.5 px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium" title={machine.name}>
                        {machine.id}
                      </span>
                      <MachineStatusBadge status={machine.status} />
                    </div>
                  </div>
                  <div
                    className={`relative overflow-hidden ${unavailable ? 'bg-slate-100' : ''}`}
                    style={{ height: `${String(lanes * LANE_HEIGHT_PX + 4)}px` }}
                  >
                    {guides}
                    {placed.map((placedJob) => (
                      <JobBar key={placedJob.job.id} placed={placedJob} view={view} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
