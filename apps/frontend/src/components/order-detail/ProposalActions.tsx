// Approve or reject a proposal, with a countdown to its expiry. Approving another machine
// instead is in the candidates table (CandidatesTable).
import type { RoutingDecision } from '@factorymustgrow/shared';
import { useState, type SyntheticEvent } from 'react';
import { ApiError } from '../../api/client';
import {
  useApproveDecision,
  useIsProposalActionRunning,
  useRejectDecision,
} from '../../api/queries';
import { ErrorMessage } from '../general/ErrorMessage';
import { ExpiryCountdown } from './ExpiryCountdown';

export function ProposalActions({ decision }: { decision: RoutingDecision }) {
  const approve = useApproveDecision(decision.orderId);
  const reject = useRejectDecision(decision.orderId);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  // Also busy while another machine is being approved from the candidates table.
  const busy = useIsProposalActionRunning(decision.orderId);

  const submitReject = (event: SyntheticEvent) => {
    event.preventDefault();
    reject.mutate({ decisionId: decision.id, reason });
  };

  const reasonError =
    reject.error instanceof ApiError
      ? reject.error.issues.find((issue) => issue.path === 'reason')?.message
      : undefined;

  return (
    <div className="space-y-3 border border-l-4 border-wait/50 border-l-wait bg-wait-wash/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ExpiryCountdown decision={decision} />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              approve.mutate(decision.id);
            }}
            className="btn btn-approve"
          >
            {approve.isPending ? 'Approving…' : 'Approve'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setRejecting((open) => !open);
            }}
            className="btn btn-secondary"
          >
            Reject…
          </button>
        </div>
      </div>

      {approve.error && <ErrorMessage error={approve.error} />}

      {rejecting && (
        <form onSubmit={submitReject} className="space-y-2">
          <label className="block text-sm font-medium" htmlFor="reject-reason">
            Why are you rejecting this proposal?
          </label>
          <textarea
            id="reject-reason"
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
            }}
            maxLength={500}
            rows={2}
            required
            className="input"
            placeholder="For example: the customer prefers the London site"
          />
          {reasonError && <p className="text-sm text-fault">{reasonError}</p>}
          {reject.error && !reasonError && <ErrorMessage error={reject.error} />}
          <button type="submit" disabled={busy || reason.trim() === ''} className="btn btn-primary">
            {reject.isPending ? 'Rejecting…' : 'Reject proposal'}
          </button>
        </form>
      )}
    </div>
  );
}
