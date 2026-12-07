import type { RoutingDecisionStatus } from '@factorymustgrow/shared';
import { decisionStatusLabels } from '../../lib/format';
import { decisionTone } from '../../lib/tones';
import { StatusTag } from '../general/StatusTag';

export function DecisionStatusBadge({ status }: { status: RoutingDecisionStatus }) {
  return <StatusTag tone={decisionTone[status]}>{decisionStatusLabels[status]}</StatusTag>;
}
