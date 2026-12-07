// Inject a failure into a working machine, or reset a broken one. Both only queue a command:
// the machine picks it up with its next heartbeat, and its status changes when it confirms.
// Until then, a note says the command is on its way.
import type { Machine } from '@factorymustgrow/shared';
import { useEffect } from 'react';
import { useFailMachine, useResetMachine } from '../../api/queries';
import { ErrorMessage } from '../general/ErrorMessage';

export function MachineActions({ machine, siteId }: { machine: Machine; siteId: string }) {
  const fail = useFailMachine(siteId);
  const reset = useResetMachine(siteId);
  const working = machine.status === 'IDLE' || machine.status === 'RUNNING';
  const busy = fail.isPending || reset.isPending;

  // Sent, and the machine hasn't confirmed yet (its status hasn't changed).
  const failOnItsWay = fail.isSuccess && working;
  const resetOnItsWay = reset.isSuccess && machine.status === 'ERROR';

  // Once the status has changed, the sent command is done with. Without this, a machine that
  // later gets back to the old status some other way (a restarted simulator, another tab)
  // would show "waiting" again, with its button disabled.
  const { reset: forgetFail } = fail;
  const { reset: forgetReset } = reset;
  useEffect(() => {
    if (fail.isSuccess && !working) forgetFail();
  }, [fail.isSuccess, working, forgetFail]);
  useEffect(() => {
    if (reset.isSuccess && machine.status !== 'ERROR') forgetReset();
  }, [reset.isSuccess, machine.status, forgetReset]);

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      {machine.status === 'ERROR' ? (
        <button
          type="button"
          disabled={busy || resetOnItsWay}
          onClick={() => {
            fail.reset();
            reset.mutate(machine.id);
          }}
          className="btn btn-sm btn-primary"
        >
          {reset.isPending ? 'Resetting…' : 'Reset'}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || failOnItsWay || !working}
          title={working ? undefined : 'Only an idle or running machine can be made to fail'}
          onClick={() => {
            reset.reset();
            fail.mutate(machine.id);
          }}
          className="btn btn-sm btn-danger"
        >
          {fail.isPending ? 'Sending…' : 'Inject failure'}
        </button>
      )}
      {(failOnItsWay || resetOnItsWay) && (
        <p className="text-xs text-ink-muted">Sent; waiting for the machine…</p>
      )}
      {fail.error && <ErrorMessage error={fail.error} />}
      {reset.error && <ErrorMessage error={reset.error} />}
    </div>
  );
}
