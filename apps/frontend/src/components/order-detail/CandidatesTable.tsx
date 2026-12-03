// Every machine routing considered: why the winner won and why the others lost (rule 4).
// For a proposal, each other viable machine can be approved instead (`choice`).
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
  choice,
}: {
  candidates: RoutingCandidate[];
  chosenMachineId: string | null;
  choice?: CandidateChoice;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-50 text-xs text-slate-500 uppercase">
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
        <tbody className="divide-y divide-slate-100 bg-white">
          {candidates.map((candidate) => {
            const chosen = candidate.machineId === chosenMachineId;
            return (
              <tr key={candidate.machineId} className={chosen ? 'bg-green-50' : undefined}>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className="font-medium">{candidate.machineId}</span>
                  <span className="ml-2 text-slate-400">{candidate.siteId}</span>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {candidate.rank !== null ? (
                    <span className={chosen ? 'font-medium text-green-800' : undefined}>
                      {chosen ? (choice ? 'Proposed' : 'Chosen') : `Rank ${String(candidate.rank)}`}
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      {candidate.rejectionReason
                        ? rejectionReasonLabels[candidate.rejectionReason]
                        : 'Rejected'}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                  {formatDateTime(candidate.earliestStart)}
                </td>
                <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                  {formatDateTime(candidate.arrivalAt)}
                </td>
                <td
                  className={`px-3 py-2 text-right whitespace-nowrap tabular-nums ${
                    candidate.slackMinutes !== null && candidate.slackMinutes < 0
                      ? 'text-red-700'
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
                        className="rounded-md border border-green-700 bg-white px-2.5 py-1 text-xs font-medium text-green-800 hover:bg-green-50 disabled:opacity-50"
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
