// How each kind of job looks on the timeline, shared by the bars and the legend. Full class
// names, so Tailwind finds them.
import type { QueueJob } from '@factorymustgrow/shared';

export type BarKind = 'running' | 'approved' | 'proposed' | 'complete' | 'released';

export const barClassNames: Record<BarKind, string> = {
  running: 'border border-blue-700 bg-blue-600 text-white',
  approved: 'border border-blue-300 bg-blue-100 text-blue-900',
  proposed: 'border border-dashed border-blue-500 bg-white text-blue-800',
  complete: 'border border-emerald-300 bg-emerald-50 text-emerald-900',
  released: 'bar-released border border-red-300 text-red-800 line-through',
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
