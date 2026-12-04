// One job on the timeline. Links to its order, or, for a reroute waiting for approval, to
// its card on the reroute review screen.
import { Link } from 'react-router';
import { decisionStatusLabels, formatDateTime } from '../../lib/format';
import { percentOf, type PlacedJob, type TimeWindow } from '../../lib/schedule';
import { rerouteAnchor } from '../reroutes/RerouteCard';
import { barClassNames, barKind, barLabels } from './bar-styles';

// Height of one lane of a machine's row, in pixels; a bar leaves a little gap below it.
export const LANE_HEIGHT_PX = 30;
const BAR_GAP_PX = 4;

export function JobBar({ placed, view }: { placed: PlacedJob; view: TimeWindow }) {
  const { job, start, end, lane, overrun } = placed;
  const kind = barKind(job);
  const left = Math.max(0, percentOf(view, start));
  const right = Math.min(100, percentOf(view, end));
  const cutAtStart = start < view.from;
  const cutAtEnd = end > view.to;

  const to =
    kind === 'proposed' && job.decision.kind === 'REROUTE'
      ? `/reroutes#${rerouteAnchor(job.order.id)}`
      : `/orders/${job.order.id}`;
  const name = `${job.order.partName} × ${String(job.order.quantity)}`;
  const description = [
    name,
    `${barLabels[kind]} · ${job.decision.kind === 'REROUTE' ? 'reroute' : 'routing'} ${decisionStatusLabels[job.decision.status].toLowerCase()}`,
    `Planned ${formatDateTime(job.plannedStart)} – ${formatDateTime(job.plannedEnd)}`,
    ...(overrun ? ['Still running after its planned end'] : []),
  ].join('\n');

  return (
    <Link
      to={to}
      title={description}
      aria-label={description}
      className={`absolute flex items-center overflow-hidden px-1.5 text-xs font-medium whitespace-nowrap hover:z-10 hover:brightness-95 ${barClassNames[kind]} ${
        cutAtStart ? 'rounded-l-none border-l-0' : 'rounded-l'
      } ${cutAtEnd ? 'rounded-r-none border-r-0' : 'rounded-r'}`}
      style={{
        left: `${String(left)}%`,
        width: `max(3px, ${String(right - left)}%)`,
        top: `${String(lane * LANE_HEIGHT_PX + BAR_GAP_PX)}px`,
        height: `${String(LANE_HEIGHT_PX - BAR_GAP_PX)}px`,
      }}
    >
      <span className="truncate">{name}</span>
    </Link>
  );
}
