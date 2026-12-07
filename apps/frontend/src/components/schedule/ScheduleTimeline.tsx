// The schedule timeline: one row per machine, grouped by site, with a bar per job across the
// window, hour ticks along the top and a line at now. Plain CSS: every bar is positioned by
// percentages of the window, so the timeline stretches with the page.
import type { Schedule } from '@factorymustgrow/shared';
import { hourTicks, percentOf, placeJobs, type TimeWindow } from '../../lib/schedule';
import { MachineStatusBadge, SiteStatusBadge } from '../network/StatusBadges';
import { JobBar, LANE_HEIGHT_PX } from './JobBar';

// The label column and the track column, the same in every row so the tracks line up.
const ROW_GRID = 'grid grid-cols-[14.5rem_1fr]';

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
          className={`absolute inset-y-0 w-px ${new Date(tick).getHours() === 0 ? 'bg-ink/30' : 'bg-rule-soft'}`}
          style={{ left: `${String(percentOf(view, tick))}%` }}
        />
      ))}
      {showNow && (
        <div
          aria-hidden
          className="absolute inset-y-0 z-20 border-l-2 border-dashed border-fault"
          style={{ left: `${String(nowPercent)}%` }}
        />
      )}
    </>
  );

  return (
    <div className="sheet overflow-x-auto">
      <div className="min-w-[52rem]">
        <div className={`${ROW_GRID} border-b border-ink/70 font-mono text-[11px] text-ink-muted`}>
          <div className="px-3 py-2 font-medium tracking-wider uppercase">Machine</div>
          <div className="relative h-8 overflow-hidden">
            {ticks.map((tick) => {
              const midnight = new Date(tick).getHours() === 0;
              return (
                <span
                  key={tick}
                  className={`absolute top-0 flex h-full items-center border-l pl-1 tabular-nums ${
                    midnight ? 'border-ink/50 font-medium text-ink' : 'border-rule'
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
                className="absolute top-0 z-20 h-full border-l-2 border-dashed border-fault"
                style={{ left: `${String(nowPercent)}%` }}
              />
            )}
          </div>
        </div>

        {schedule.sites.map((site) => (
          <section key={site.id} aria-label={`Site ${site.name}`}>
            <div className="flex items-center gap-2 border-b border-ink/30 bg-paper px-3 py-1.5 text-sm">
              <span className="font-semibold">{site.name}</span>
              <span className="font-mono text-xs text-ink-muted">{site.id}</span>
              <SiteStatusBadge status={site.status} />
            </div>

            {site.machines.length === 0 && (
              <p className="border-b border-rule px-3 py-2 text-sm text-ink-muted">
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
                <div key={machine.id} className={`${ROW_GRID} border-b border-rule`}>
                  <div className="min-w-0 space-y-0.5 px-3 py-1.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-mono text-xs font-medium" title={machine.name}>
                        {machine.id}
                      </span>
                      <MachineStatusBadge status={machine.status} />
                    </div>
                  </div>
                  <div
                    className={`relative overflow-hidden ${unavailable ? 'track-unavailable' : ''}`}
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
