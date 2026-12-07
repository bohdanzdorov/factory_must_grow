import { OrderStatusSchema, type OrderStatus } from '@factorymustgrow/shared';
import { Link, useSearchParams } from 'react-router';
import { useOrders } from '../api/queries';
import { ErrorMessage } from '../components/general/ErrorMessage';
import { OrdersTable } from '../components/orders/OrdersTable';
import { orderStatusLabels } from '../lib/format';

export function OrdersPage() {
  // The filter lives in the URL (?status=BLOCKED), so it survives a refresh.
  const [params, setParams] = useSearchParams();
  const parsedStatus = OrderStatusSchema.safeParse(params.get('status'));
  const status: OrderStatus | undefined = parsedStatus.success ? parsedStatus.data : undefined;
  const orders = useOrders(status);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-4">
          <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
          <Link to="/orders/new" className="btn btn-primary">
            New order
          </Link>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="label">Status</span>
          <select
            value={status ?? ''}
            onChange={(event) => {
              setParams(event.target.value ? { status: event.target.value } : {});
            }}
            className="input w-auto py-1.5"
          >
            <option value="">All</option>
            {OrderStatusSchema.options.map((option) => (
              <option key={option} value={option}>
                {orderStatusLabels[option]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {orders.error && <ErrorMessage error={orders.error} />}
      {orders.isPending && <p className="text-sm text-ink-muted">Loading orders…</p>}
      {orders.data && <OrdersTable orders={orders.data} status={status} />}
    </div>
  );
}
