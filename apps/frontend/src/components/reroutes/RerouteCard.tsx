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
      className={`scroll-mt-4 space-y-4 rounded-2xl border bg-slate-50 p-4 sm:p-5 ${
        highlighted ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'
      }`}
    >
      <div className="space-y-3">
        <Link
          to={`/orders/${order.id}`}
          className="text-lg font-semibold text-blue-700 hover:underline"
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
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-medium">Released job</p>
          <p>
            Was booked on <span className="font-medium">{releasedJob.machineId}</span> at{' '}
            {releasedJob.siteId}, {formatDateTime(releasedJob.plannedStart)} –{' '}
            {formatDateTime(releasedJob.plannedEnd)}. It was taken off when that machine failed.
          </p>
        </div>
      ) : (
        <p className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          No approved work was lost: the failed machine only held a proposal that nobody had
          approved yet.
        </p>
      )}

      <DecisionCard decision={decision} />
    </article>
  );
}
