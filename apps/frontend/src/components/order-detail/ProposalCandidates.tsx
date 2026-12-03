// A proposal's candidates, where the operator can approve another viable machine instead of
// the proposed one. Its slot was only free when routing ran, so this can fail with 409 if
// another order has taken it since.
import type { RoutingDecision } from '@factorymustgrow/shared';
import { useApproveAlternative, useIsProposalActionRunning } from '../../api/queries';
import { ErrorMessage } from '../general/ErrorMessage';
import { CandidatesTable } from './CandidatesTable';

export function ProposalCandidates({ decision }: { decision: RoutingDecision }) {
  const approveAlternative = useApproveAlternative(decision.orderId);
  const busy = useIsProposalActionRunning(decision.orderId);

  return (
    <div className="space-y-2">
      {approveAlternative.error && <ErrorMessage error={approveAlternative.error} />}
      <CandidatesTable
        candidates={decision.candidates}
        chosenMachineId={decision.chosenMachineId}
        choice={{
          onChoose: (machineId) => {
            approveAlternative.mutate({ decisionId: decision.id, machineId });
          },
          choosingMachineId: approveAlternative.isPending
            ? approveAlternative.variables.machineId
            : null,
          disabled: busy,
        }}
      />
    </div>
  );
}
