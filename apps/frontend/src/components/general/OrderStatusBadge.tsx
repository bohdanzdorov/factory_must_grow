import type { OrderStatus } from '@factorymustgrow/shared';
import { orderStatusLabels } from '../../lib/format';
import { orderTone } from '../../lib/tones';
import { StatusTag } from './StatusTag';

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <StatusTag tone={orderTone[status]}>{orderStatusLabels[status]}</StatusTag>;
}
