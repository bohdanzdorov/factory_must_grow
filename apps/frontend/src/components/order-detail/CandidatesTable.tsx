// Every machine routing considered: why the winner won and why the others lost (rule 4).
// For a proposal, each other viable machine can be approved instead (`choice`). The machine
// the decision picked reads "Chosen", in green, only if the decision was approved; a rejected,
// expired or superseded one only ever proposed it.
import type { RoutingCandidate } from '@factorymustgrow/shared';
import { formatDateTime, formatMinutes, rejectionReasonLabels } from '../../lib/format';

export interface CandidateChoice {
  onChoose: (machineId: string) => void;
  // The machine being approved right now, if any.
  choosingMachineId: string | null;
  disabled: boolean;
}

export function CandidatesTable({
  candidates,
  chosenMachineId,
  approved = false,
  choice,
}: {
  candidates: RoutingCandidate[];
  chosenMachineId: string | null;
  // Whether the decision was approved, so its machine got the work.
  approved?: boolean;
  choice?: CandidateChoice;
}) {
  return (
    <div className="overflow-x-auto border border-ink/40">
      <table className="w-full text-left text-sm">
        <thead className="table-head bg-paper/60">
          <tr>
            <th className="px-3 py-2 font-medium">Machine</th>
            <th className="px-3 py-2 font-medium">Result</th>
            <th className="px-3 py-2 font-medium">Starts</th>
            <th className="px-3 py-2 font-medium">Arrives</th>
            <th className="px-3 py-2 text-right font-medium">Time to spare</th>
            {choice && (
              <th className="px-3 py-2 font-medium">
                <span className="sr-only">Action</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule bg-sheet">
          {candidates.map((candidate) => {
            const chosen = candidate.machineId === chosenMachineId;
            // The live proposal, or the machine that got the work.
            const highlighted = chosen && (approved || choice !== undefined);
            return (
              <tr key={candidate.machineId} className={highlighted ? 'bg-ok-wash' : undefined}>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className="font-mono font-medium">{candidate.machineId}</span>
                  <span className="ml-2 font-mono text-ink-muted">{candidate.siteId}</span>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {candidate.rank !== null ? (
                    <span
                      className={
                        highlighted ? 'font-semibold text-ok' : chosen ? 'font-medium' : undefined
                      }
                    >
                      {chosen
                        ? approved
                          ? 'Chosen'
                          : 'Proposed'
                        : `Rank ${String(candidate.rank)}`}
                    </span>
                  ) : (
                    <span className="text-ink-muted">
                      {candidate.rejectionReason
                        ? rejectionReasonLabels[candidate.rejectionReason]
                        : 'Rejected'}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 font-mono whitespace-nowrap tabular-nums">
                  {formatDateTime(candidate.earliestStart)}
                </td>
                <td className="px-3 py-2 font-mono whitespace-nowrap tabular-nums">
                  {formatDateTime(candidate.arrivalAt)}
                </td>
                <td
                  className={`px-3 py-2 text-right font-mono whitespace-nowrap tabular-nums ${
                    candidate.slackMinutes !== null && candidate.slackMinutes < 0
                      ? 'text-fault'
                      : ''
                  }`}
                >
                  {candidate.slackMinutes === null ? '—' : formatMinutes(candidate.slackMinutes)}
                </td>
                {choice && (
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {candidate.rank !== null && !chosen && (
                      <button
                        type="button"
                        disabled={choice.disabled}
                        title={`Approve ${candidate.machineId} instead of the proposed machine`}
                        onClick={() => {
                          choice.onChoose(candidate.machineId);
                        }}
                        className="btn btn-sm border-ok bg-sheet text-ok hover:enabled:bg-ok-wash"
                      >
                        {choice.choosingMachineId === candidate.machineId
                          ? 'Approving…'
                          : 'Approve instead'}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
