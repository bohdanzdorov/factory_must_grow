import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { useReroutes } from '../api/queries';
import { ErrorMessage } from '../components/general/ErrorMessage';
import { RerouteCard, rerouteAnchor } from '../components/reroutes/RerouteCard';

// The reroute review screen (rule 8): every order whose machine failed and that now has a
// proposed new machine, the one that expires first at the top.
export function ReroutesPage() {
  const reroutes = useReroutes();
  const { hash } = useLocation();
  const loaded = reroutes.data !== undefined;

  // A link from the network panel names one order (#reroute-<id>): scroll to it once the
  // list has loaded. Not on every poll, so the page doesn't jump while the operator reads.
  useEffect(() => {
    if (!loaded || !hash) return;
    const anchor = anchorFromHash(hash);
    if (anchor) document.getElementById(anchor)?.scrollIntoView({ block: 'start' });
  }, [loaded, hash]);

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Reroutes</h1>
        <p className="text-sm text-ink-muted">
          Orders whose machine failed, each with a proposed new machine. Approve it, approve another
          machine instead, or reject it and route the order again.
        </p>
      </div>

      {reroutes.error && <ErrorMessage error={reroutes.error} />}
      {reroutes.isPending && <p className="text-sm text-ink-muted">Loading reroutes…</p>}
      {reroutes.data?.length === 0 && (
        <p className="sheet px-4 py-6 text-center text-sm text-ink-muted">
          No reroutes waiting. When a machine fails, the orders it held show up here.
        </p>
      )}

      {reroutes.data?.map((review) => (
        <RerouteCard
          key={review.order.id}
          review={review}
          highlighted={hash === `#${rerouteAnchor(review.order.id)}`}
        />
      ))}
    </div>
  );
}

// The element id named after the # in the URL, or null when it isn't valid percent-encoding,
// as in a hand-edited link: decodeURIComponent throws on that, which would stop the page.
function anchorFromHash(hash: string): string | null {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
}
