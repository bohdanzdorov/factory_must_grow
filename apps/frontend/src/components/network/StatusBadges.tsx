import type { JobStatus, MachineStatus, SiteStatus } from '@factorymustgrow/shared';
import { jobStatusLabels, machineStatusLabels, siteStatusLabels } from '../../lib/format';
import { jobTone, machineSymbol, machineTone, siteTone } from '../../lib/tones';
import { StatusTag } from '../general/StatusTag';

export function SiteStatusBadge({ status }: { status: SiteStatus }) {
  return <StatusTag tone={siteTone[status]}>{siteStatusLabels[status]}</StatusTag>;
}

export function MachineStatusBadge({ status }: { status: MachineStatus }) {
  return (
    <StatusTag tone={machineTone[status]} symbol={machineSymbol[status]}>
      {machineStatusLabels[status]}
    </StatusTag>
  );
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  return <StatusTag tone={jobTone[status]}>{jobStatusLabels[status]}</StatusTag>;
}
