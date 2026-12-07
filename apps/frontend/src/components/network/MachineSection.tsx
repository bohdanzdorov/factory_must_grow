// One machine in the site panel: its status, capabilities, actions and queue of active jobs.
// A running job shows how far along it is.
import type { SiteQueue } from '@factorymustgrow/shared';
import { Link } from 'react-router';
import { useSimulatedTime } from '../../hooks/useSimulatedTime';
import { capabilityLabels, formatDateTime } from '../../lib/format';
import { machineTone, toneBackground } from '../../lib/tones';
import { DecisionStatusBadge } from '../order-detail/DecisionStatusBadge';
import { rerouteAnchor } from '../reroutes/RerouteCard';
import { MachineActions } from './MachineActions';
import { JobStatusBadge, MachineStatusBadge } from './StatusBadges';

export type QueueMachine = SiteQueue['machines'][number];
type QueueJob = QueueMachine['jobs'][number];

export function MachineSection({ machine, siteId }: { machine: QueueMachine; siteId: string }) {
  return (
    <div className="sheet relative space-y-3 p-3 pl-4">
      {/* A strip down the left edge in the machine's status colour. */}
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-1 ${toneBackground[machineTone[machine.status]]}`}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{machine.name}</span>
            <MachineStatusBadge status={machine.status} />
          </div>
          <p className="font-mono text-xs text-ink-muted">{machine.id}</p>
          <p className="mt-1 text-xs text-ink-muted">
            {machine.capabilities.map((c) => capabilityLabels[c.capability]).join(' · ')}
          </p>
        </div>
        <MachineActions machine={machine} siteId={siteId} />
      </div>

      {machine.jobs.length === 0 ? (
        <p className="text-sm text-ink-muted">Nothing planned.</p>
      ) : (
        <ol className="divide-y divide-rule border border-rule bg-paper/60">
          {machine.jobs.map((job) => (
            <li key={job.id} className="space-y-1 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <Link to={`/orders/${job.order.id}`} className="link truncate">
                  {job.order.partName} × {job.order.quantity}
                </Link>
                <JobStatusBadge status={job.status} />
              </div>
              {job.status === 'RUNNING' && <JobProgress job={job} />}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                <span className="font-mono tabular-nums">
                  {formatDateTime(job.plannedStart)} – {formatDateTime(job.plannedEnd)}
                </span>
                <span className="flex items-center gap-1">
                  {job.decision.kind === 'REROUTE' &&
                    (job.decision.status === 'PROPOSED' ? (
                      <Link
                        to={`/reroutes#${rerouteAnchor(job.order.id)}`}
                        className="font-medium text-wait underline underline-offset-2"
                      >
                        Review reroute
                      </Link>
                    ) : (
                      <span>Reroute</span>
                    ))}
                  <DecisionStatusBadge status={job.decision.status} />
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// How much of a running job's planned time has passed, by the simulated clock. A job can run
// past its planned end; the bar then stays full.
function JobProgress({ job }: { job: QueueJob }) {
  const time = useSimulatedTime();
  if (!time) return null;

  const start = Date.parse(job.plannedStart);
  const end = Date.parse(job.plannedEnd);
  const fraction = end > start ? Math.min(1, Math.max(0, (time.now - start) / (end - start))) : 1;
  const percent = Math.round(fraction * 100);

  return (
    <div className="flex items-center gap-2">
      <div
        role="progressbar"
        aria-label="Job progress"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 flex-1 border border-run/40 bg-sheet"
      >
        <div
          className="h-full bg-run transition-[width] duration-1000 ease-linear"
          style={{ width: `${String(percent)}%` }}
        />
      </div>
      <span className="w-9 text-right font-mono text-xs text-run tabular-nums">{percent}%</span>
    </div>
  );
}
