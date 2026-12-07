// Catches an error thrown while a page renders, so the rest of the app (the header, the other
// pages) keeps working and the operator sees what went wrong instead of a blank screen. React
// only offers this as a class component. The layout gives it a new key on every page change,
// which clears the error.
import { Component, type ReactNode } from 'react';
import { ErrorMessage } from './ErrorMessage';

interface State {
  error: Error | null;
}

export class PageErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="mx-auto max-w-2xl space-y-3 px-4 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">This page stopped working</h1>
        <p className="text-sm text-ink-muted">
          The other pages still work. Reloading the page may help.
        </p>
        <ErrorMessage error={this.state.error} />
      </div>
    );
  }
}
