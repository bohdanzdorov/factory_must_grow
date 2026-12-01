// The panel beside the map for one site: its status, each machine with its queue and
// actions, and the site's recent machine events.
import { useSiteQueue, useSetSiteStatus } from '../../api/queries';
import { ErrorMessage } from '../general/ErrorMessage';
import { EventLog } from './EventLog';
import { MachineSection } from './MachineSection';
import { SiteStatusBadge } from './StatusBadges';

interface Props {
  siteId: string;
  onClose: () => void;
}

export function SitePanel({ siteId, onClose }: Props) {
  const queue = useSiteQueue(siteId);
  const setStatus = useSetSiteStatus(siteId);
  const site = queue.data;

  return (
    <aside
      aria-label="Site details"
      className="flex h-full w-[28rem] shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-white"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{site?.name ?? siteId}</h2>
            {site && <SiteStatusBadge status={site.status} />}
          </div>
          {site && (
            <p className="text-sm text-slate-500">
              {site.city}, {site.country} · {site.id}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          title="Close (Esc)"
          className="rounded-md px-2 py-1 text-lg leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          ×
        </button>
      </div>

      <div className="space-y-5 px-4 py-4">
        {queue.error && <ErrorMessage error={queue.error} />}
        {queue.isPending && <p className="text-sm text-slate-500">Loading site…</p>}

        {site && (
          <div className="space-y-2">
            {site.status === 'UP' ? (
              <button
                type="button"
                disabled={setStatus.isPending}
                onClick={() => {
                  setStatus.mutate('DOWN');
                }}
                className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {setStatus.isPending ? 'Taking site down…' : 'Take site down'}
              </button>
            ) : (
              <button
                type="button"
                disabled={setStatus.isPending}
                onClick={() => {
                  setStatus.mutate('UP');
                }}
                className="rounded-md bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50"
              >
                {setStatus.isPending ? 'Bringing site up…' : 'Bring site up'}
              </button>
            )}
            {setStatus.error && <ErrorMessage error={setStatus.error} />}
          </div>
        )}

        {site && (
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-500 uppercase">Machines</h3>
            {site.machines.length === 0 && (
              <p className="text-sm text-slate-500">This site has no machines.</p>
            )}
            {site.machines.map((machine) => (
              <MachineSection key={machine.id} machine={machine} siteId={siteId} />
            ))}
          </section>
        )}

        <EventLog siteId={siteId} />
      </div>
    </aside>
  );
}
