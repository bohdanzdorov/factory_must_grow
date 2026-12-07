// One order waiting for its reroute: the work its machine's failure took away, then the
// proposal with its explanation, actions and the other machines that could take it instead.
import type { RerouteReview } from '@factorymustgrow/shared';
import { Link } from 'react-router';
import { capabilityLabels, formatDateTime } from '../../lib/format';
import { DecisionCard } from '../order-detail/DecisionCard';
import { Fact } from '../order-detail/Fact';

// The element id the network panel links to: /reroutes#reroute-<order id>.
export function rerouteAnchor(orderId: string): string {
  return `reroute-${orderId}`;
}

export function RerouteCard({
  review,
  highlighted,
}: {
  review: RerouteReview;
  highlighted: boolean;
}) {
  const { order, decision, releasedJob } = review;

  return (
    <article
      id={rerouteAnchor(order.id)}
      className={`scroll-mt-4 space-y-4 border bg-paper p-4 sm:p-5 ${
        highlighted ? 'border-wait ring-2 ring-wait/30' : 'border-ink/70'
      }`}
    >
      <div className="space-y-3">
        <Link
          to={`/orders/${order.id}`}
          className="text-xl font-semibold tracking-tight text-ink hover:underline"
        >
          {order.partName} × {order.quantity}
        </Link>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          <Fact
            label="Capabilities"
            value={order.requiredCapabilities.map((c) => capabilityLabels[c]).join(', ')}
          />
          <Fact label="Deadline" value={formatDateTime(order.deadline)} />
          <Fact label="Destination" value={order.destination} />
        </dl>
      </div>

      {releasedJob ? (
        <div className="space-y-1 border border-l-4 border-fault/60 border-l-fault bg-fault-wash px-4 py-3 text-sm">
          <p className="label text-fault">Released job</p>
          <p>
            Was booked on <span className="font-mono font-medium">{releasedJob.machineId}</span> at{' '}
            {releasedJob.siteId}, {formatDateTime(releasedJob.plannedStart)} –{' '}
            {formatDateTime(releasedJob.plannedEnd)}. It was taken off when that machine failed.
          </p>
        </div>
      ) : (
        <p className="border border-rule bg-sheet px-4 py-3 text-sm text-ink-muted">
          No approved work was lost: the failed machine only held a proposal that nobody had
          approved yet.
        </p>
      )}

      <DecisionCard decision={decision} />
    </article>
  );
}
