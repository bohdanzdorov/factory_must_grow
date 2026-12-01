// The home page: the network of sites on a map. Clicking a site opens its panel beside the
// map; clicking the map elsewhere or pressing Escape closes it. The selected site is in the
// URL (?site=HAM), so it survives a refresh.
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { useDestinations, useMachines, useSites } from '../api/queries';
import { ErrorMessage } from '../components/general/ErrorMessage';
import { NetworkMap } from '../components/network/NetworkMap';
import { SitePanel } from '../components/network/SitePanel';

export function NetworkPage() {
  const [params, setParams] = useSearchParams();
  const sites = useSites();
  const machines = useMachines();
  const destinations = useDestinations();

  const requestedSiteId = params.get('site');
  // An id that isn't a site (an old link, say) opens nothing.
  const selectedSite = sites.data?.find((site) => site.id === requestedSiteId) ?? null;

  const selectSite = (siteId: string | null) => {
    setParams(siteId ? { site: siteId } : {});
  };

  useEffect(() => {
    if (!requestedSiteId) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setParams({});
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [requestedSiteId, setParams]);

  const error = sites.error ?? machines.error ?? destinations.error;

  return (
    <div className="absolute inset-0 flex">
      <div className="relative min-w-0 flex-1">
        <NetworkMap
          sites={sites.data ?? []}
          machines={machines.data ?? []}
          destinations={destinations.data ?? []}
          selectedSiteId={selectedSite?.id ?? null}
          onSelectSite={selectSite}
        />
        {error && (
          <div className="absolute top-4 left-4">
            <ErrorMessage error={error} />
          </div>
        )}
      </div>
      {selectedSite && (
        <SitePanel
          key={selectedSite.id}
          siteId={selectedSite.id}
          onClose={() => {
            selectSite(null);
          }}
        />
      )}
    </div>
  );
}
