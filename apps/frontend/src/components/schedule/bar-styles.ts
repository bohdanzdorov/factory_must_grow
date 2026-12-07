// How each kind of job looks on the timeline, shared by the bars and the legend. Full class
// names, so Tailwind finds them.
import type { QueueJob } from '@factorymustgrow/shared';

export type BarKind = 'running' | 'approved' | 'proposed' | 'complete' | 'released';

export const barClassNames: Record<BarKind, string> = {
  running: 'bar-running border border-run text-sheet',
  approved: 'border border-ink/70 bg-sheet text-ink',
  proposed: 'border border-dashed border-wait bg-wait-wash text-wait',
  complete: 'border border-ok/50 bg-ok-wash text-ok',
  released: 'bar-released border border-fault/70 text-fault line-through',
};

export const barLabels: Record<BarKind, string> = {
  running: 'Running',
  approved: 'Planned',
  proposed: 'Awaiting approval',
  complete: 'Complete',
  released: 'Released (machine failed)',
};

export function barKind(job: QueueJob): BarKind {
  switch (job.status) {
    case 'RUNNING':
      return 'running';
    case 'COMPLETE':
      return 'complete';
    case 'RELEASED':
    case 'CANCELLED':
      return 'released';
    case 'PLANNED':
      return job.decision.status === 'PROPOSED' ? 'proposed' : 'approved';
  }
}
