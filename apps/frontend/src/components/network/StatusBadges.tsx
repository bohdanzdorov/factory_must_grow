import type { JobStatus, MachineStatus, SiteStatus } from '@factorymustgrow/shared';
import { BADGE_CLASS_NAME } from '../../lib/badge';
import { jobStatusLabels, machineStatusLabels, siteStatusLabels } from '../../lib/format';
import { machineBadgeColors, siteBadgeColors } from './status-colors';

export function SiteStatusBadge({ status }: { status: SiteStatus }) {
  return (
    <span className={`${BADGE_CLASS_NAME} ${siteBadgeColors[status]}`}>
      {siteStatusLabels[status]}
    </span>
  );
}

export function MachineStatusBadge({ status }: { status: MachineStatus }) {
  return (
    <span className={`${BADGE_CLASS_NAME} ${machineBadgeColors[status]}`}>
      {machineStatusLabels[status]}
    </span>
  );
}

const jobColors: Record<JobStatus, string> = {
  PLANNED: 'bg-slate-100 text-slate-700',
  RUNNING: 'bg-blue-100 text-blue-800',
  COMPLETE: 'bg-emerald-100 text-emerald-800',
  RELEASED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-200 text-slate-700',
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return (
    <span className={`${BADGE_CLASS_NAME} ${jobColors[status]}`}>{jobStatusLabels[status]}</span>
  );
}
