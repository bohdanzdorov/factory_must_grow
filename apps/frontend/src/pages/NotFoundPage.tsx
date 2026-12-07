import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="space-y-3">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <Link to="/orders" className="link text-sm">
        Go to orders
      </Link>
    </div>
  );
}
