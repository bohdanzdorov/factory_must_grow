// One machine in the site panel: its status, capabilities, actions and queue of active jobs.
import type { SiteQueue } from '@factorymustgrow/shared';
import { Link } from 'react-router';
import { capabilityLabels, formatDateTime } from '../../lib/format';
import { DecisionStatusBadge } from '../order-detail/DecisionStatusBadge';
import { rerouteAnchor } from '../reroutes/RerouteCard';
import { MachineActions } from './MachineActions';
import { JobStatusBadge, MachineStatusBadge } from './StatusBadges';

export type QueueMachine = SiteQueue['machines'][number];

export function MachineSection({ machine, siteId }: { machine: QueueMachine; siteId: string }) {
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">{machine.name}</span>
            <MachineStatusBadge status={machine.status} />
          </div>
          <p className="text-xs text-slate-500">{machine.id}</p>
          <p className="mt-1 text-xs text-slate-600">
            {machine.capabilities.map((c) => capabilityLabels[c.capability]).join(' · ')}
          </p>
        </div>
        <MachineActions machine={machine} siteId={siteId} />
      </div>

      {machine.jobs.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing planned.</p>
      ) : (
        <ol className="divide-y divide-slate-100 rounded-md bg-slate-50">
          {machine.jobs.map((job) => (
            <li key={job.id} className="space-y-1 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <Link
                  to={`/orders/${job.order.id}`}
                  className="truncate font-medium text-blue-700 hover:underline"
                >
                  {job.order.partName} × {job.order.quantity}
                </Link>
                <JobStatusBadge status={job.status} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span className="tabular-nums">
                  {formatDateTime(job.plannedStart)} – {formatDateTime(job.plannedEnd)}
                </span>
                <span className="flex items-center gap-1">
                  {job.decision.kind === 'REROUTE' &&
                    (job.decision.status === 'PROPOSED' ? (
                      <Link
                        to={`/reroutes#${rerouteAnchor(job.order.id)}`}
                        className="font-medium text-amber-800 hover:underline"
                      >
                        Review reroute
                      </Link>
                    ) : (
                      <span className="text-slate-500">Reroute</span>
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
