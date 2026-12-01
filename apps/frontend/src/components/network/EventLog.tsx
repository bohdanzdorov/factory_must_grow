// The site's latest machine events, newest first. Stale events (ones that arrived after a
// newer event from the same machine and changed nothing) are marked.
import { useSiteEvents } from '../../api/queries';
import { BADGE_CLASS_NAME } from '../../lib/badge';
import { formatDateTime, machineEventLabels } from '../../lib/format';
import { ErrorMessage } from '../general/ErrorMessage';

export function EventLog({ siteId }: { siteId: string }) {
  const events = useSiteEvents(siteId);

  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-500 uppercase">Recent events</h3>
      {events.error && <ErrorMessage error={events.error} />}
      {events.data?.length === 0 && (
        <p className="text-sm text-slate-500">No events from this site's machines yet.</p>
      )}
      {events.data && events.data.length > 0 && (
        <table className="w-full text-left text-xs">
          <thead className="text-slate-500">
            <tr>
              <th className="py-1 pr-2 font-medium">Time</th>
              <th className="py-1 pr-2 font-medium">Machine</th>
              <th className="py-1 font-medium">Event</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {events.data.map((event) => (
              <tr key={event.id} className={event.stale ? 'text-slate-400' : undefined}>
                <td className="py-1 pr-2 whitespace-nowrap tabular-nums">
                  {formatDateTime(event.receivedAt)}
                </td>
                <td className="py-1 pr-2 whitespace-nowrap">{event.machineId}</td>
                <td className="py-1">
                  <span title={event.jobId ? `Job ${event.jobId}` : undefined}>
                    {machineEventLabels[event.type]}
                  </span>
                  {event.stale && (
                    <span
                      className={`${BADGE_CLASS_NAME} ml-1 bg-amber-100 text-amber-800`}
                      title="Arrived after a newer event from this machine, so it changed nothing"
                    >
                      Stale
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
