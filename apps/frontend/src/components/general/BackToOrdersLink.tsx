import { Link } from 'react-router';

export function BackToOrdersLink() {
  return (
    <Link
      to="/orders"
      className="font-mono text-xs tracking-wider text-ink-muted uppercase hover:text-ink"
    >
      ← All orders
    </Link>
  );
}
