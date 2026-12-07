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
      className="flex h-full w-[28rem] shrink-0 flex-col overflow-y-auto border-l border-ink bg-sheet"
    >
      <div className="flex items-start justify-between gap-3 border-b border-ink/70 px-4 py-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">{site?.name ?? siteId}</h2>
            {site && <SiteStatusBadge status={site.status} />}
          </div>
          {site && (
            <p className="font-mono text-xs text-ink-muted">
              {site.id} · {site.city}, {site.country}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          title="Close (Esc)"
          className="border border-transparent px-2 py-1 text-lg leading-none text-ink-muted hover:border-ink/40 hover:text-ink"
        >
          ×
        </button>
      </div>

      <div className="space-y-5 px-4 py-4">
        {queue.error && <ErrorMessage error={queue.error} />}
        {queue.isPending && <p className="text-sm text-ink-muted">Loading site…</p>}

        {site && (
          <div className="space-y-2">
            {site.status === 'UP' ? (
              <button
                type="button"
                disabled={setStatus.isPending}
                onClick={() => {
                  setStatus.mutate('DOWN');
                }}
                className="btn btn-danger"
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
                className="btn btn-approve"
              >
                {setStatus.isPending ? 'Bringing site up…' : 'Bring site up'}
              </button>
            )}
            {setStatus.error && <ErrorMessage error={setStatus.error} />}
          </div>
        )}

        {site && (
          <section className="space-y-3">
            <h3 className="label">Machines</h3>
            {site.machines.length === 0 && (
              <p className="text-sm text-ink-muted">This site has no machines.</p>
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
