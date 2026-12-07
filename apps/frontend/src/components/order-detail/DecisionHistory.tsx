import type { RoutingDecision } from '@factorymustgrow/shared';
import { formatDateTime } from '../../lib/format';
import { DecisionCard } from './DecisionCard';
import { DecisionStatusBadge } from './DecisionStatusBadge';

// An order's earlier decisions, newest first, each collapsed to one line until opened.
export function DecisionHistory({ decisions }: { decisions: RoutingDecision[] }) {
  if (decisions.length === 0) return null;

  return (
    <div className="space-y-2">
      <h2 className="label">Earlier decisions ({decisions.length})</h2>
      {decisions.map((decision) => (
        <details key={decision.id} className="group">
          <summary className="cursor-pointer text-sm text-ink-muted hover:text-ink">
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="font-mono">{formatDateTime(decision.createdAt)}</span>
              <DecisionStatusBadge status={decision.status} />
              <span className="font-mono">{decision.chosenMachineId ?? 'No machine'}</span>
            </span>
          </summary>
          <div className="mt-2">
            <DecisionCard decision={decision} />
          </div>
        </details>
      ))}
    </div>
  );
}
