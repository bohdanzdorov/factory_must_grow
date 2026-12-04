import { useSearchParams } from 'react-router';
import { useSchedule } from '../api/queries';
import { ErrorMessage } from '../components/general/ErrorMessage';
import { ScheduleLegend } from '../components/schedule/ScheduleLegend';
import { ScheduleTimeline } from '../components/schedule/ScheduleTimeline';
import { useSimulatedTime } from '../hooks/useSimulatedTime';
import { formatDateTime } from '../lib/format';
import {
  DEFAULT_RANGE,
  SCHEDULE_RANGES,
  fixedWindow,
  followingWindow,
  isScheduleRange,
  isValidWindowStart,
  rangeMs,
  type ScheduleRange,
} from '../lib/schedule';

const buttonClassName =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';

// The schedule timeline (W4-03). The window lives in the URL (?range=1d&start=…), so it
// survives a refresh; without a start it follows the clock.
export function SchedulePage() {
  const [params, setParams] = useSearchParams();
  const rangeParam = params.get('range');
  const range: ScheduleRange = isScheduleRange(rangeParam) ? rangeParam : DEFAULT_RANGE;
  // A start that is missing, unreadable or out of range means: follow the clock.
  const startParam = Date.parse(params.get('start') ?? '');
  const following = !isValidWindowStart(startParam, range);

  const time = useSimulatedTime();
  const now = time?.now ?? null;
  const view = following
    ? now === null
      ? null
      : followingWindow(now, range)
    : fixedWindow(startParam, range);

  const schedule = useSchedule(
    view && { from: new Date(view.from).toISOString(), to: new Date(view.to).toISOString() },
  );

  // Replaces the history entry rather than adding one, so Back leaves the page instead of
  // stepping through every window looked at.
  const update = (changes: { range?: ScheduleRange; start?: number | null }) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (changes.range) next.set('range', changes.range);
        if (changes.start === null) next.delete('start');
        else if (changes.start !== undefined)
          next.set('start', new Date(changes.start).toISOString());
        return next;
      },
      { replace: true },
    );
  };
  const shift = (direction: -1 | 1) => {
    if (!view) return;
    const start = view.from + (direction * rangeMs(range)) / 2;
    if (isValidWindowStart(start, range)) update({ start });
  };

  // The previous window stays on screen while the next one loads. Dim it when the operator
  // asked for another window, but not when a followed window moves on by itself once a
  // simulated hour: that would flicker about once a real minute.
  const data = schedule.data;
  const movedByItself =
    following &&
    data !== undefined &&
    Date.parse(data.to) - Date.parse(data.from) === rangeMs(range);
  const dimmed = schedule.isPlaceholderData && !movedByItself;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Schedule</h1>
          <p className="text-sm text-slate-600">
            {view
              ? `${formatDateTime(new Date(view.from).toISOString())} – ${formatDateTime(new Date(view.to).toISOString())}`
              : 'Reading the clock…'}
            {following ? ' · following the clock' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Range" className="flex">
            {(Object.keys(SCHEDULE_RANGES) as ScheduleRange[]).map((option, index, all) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === range}
                onClick={() => {
                  update({ range: option });
                }}
                className={`border border-slate-300 px-3 py-1.5 text-sm font-medium ${
                  option === range ? 'bg-slate-800 text-white' : 'bg-white hover:bg-slate-50'
                } ${index === 0 ? 'rounded-l-md' : '-ml-px'} ${index === all.length - 1 ? 'rounded-r-md' : ''}`}
              >
                {SCHEDULE_RANGES[option].label}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={!view}
              onClick={() => {
                shift(-1);
              }}
              className={buttonClassName}
            >
              ← Earlier
            </button>
            <button
              type="button"
              disabled={following}
              onClick={() => {
                update({ start: null });
              }}
              className={buttonClassName}
            >
              Now
            </button>
            <button
              type="button"
              disabled={!view}
              onClick={() => {
                shift(1);
              }}
              className={buttonClassName}
            >
              Later →
            </button>
          </div>
        </div>
      </div>

      {schedule.error && <ErrorMessage error={schedule.error} />}
      {schedule.isPending && <p className="text-sm text-slate-500">Loading schedule…</p>}
      {data && (
        <div className={`space-y-3 ${dimmed ? 'opacity-60' : ''}`}>
          <ScheduleTimeline schedule={data} now={now} />
          <ScheduleLegend />
        </div>
      )}
    </div>
  );
}
