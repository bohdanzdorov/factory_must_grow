import { NavLink, Outlet, useLocation, useMatch } from 'react-router';
import { useReroutes } from '../../api/queries';
import { tagTone } from '../../lib/tones';
import { PageErrorBoundary } from '../general/PageErrorBoundary';
import { SimulatedClock } from './SimulatedClock';

// A tab in the header; the current page's tab is underlined in ink.
const navLinkClassName = ({ isActive }: { isActive: boolean }) =>
  `relative flex items-center px-2.5 ${
    isActive
      ? 'font-semibold text-ink after:absolute after:inset-x-1 after:-bottom-[3px] after:h-[3px] after:bg-ink'
      : 'text-ink-muted hover:text-ink'
  }`;

// The frame around every page: the header with navigation and the simulated clock, closed off
// by a double rule like the border of a drawing. The network map (the home page) fills the
// rest of the window; other pages are centred. A page that crashes shows an error under the
// header instead of blanking the app; going to another page starts afresh.
export function Layout() {
  const isNetwork = useMatch({ path: '/', end: true }) !== null;
  const { pathname } = useLocation();
  const waitingReroutes = useReroutes().data?.length ?? 0;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b-[3px] border-double border-ink bg-sheet">
        <div
          className={`flex flex-wrap items-stretch justify-between gap-x-6 px-4 ${isNetwork ? '' : 'mx-auto max-w-6xl'}`}
        >
          <div className="flex flex-wrap items-stretch gap-x-6">
            <span className="flex items-center gap-2 py-2.5">
              <span
                aria-hidden
                className="border border-ink px-1.5 font-mono text-[11px] leading-5 font-medium tracking-wider"
              >
                FMG
              </span>
              <span className="text-[15px] font-semibold tracking-tight">Factory Must Grow</span>
            </span>
            <nav className="flex items-stretch gap-1 text-sm">
              <NavLink to="/" end className={navLinkClassName}>
                Network
              </NavLink>
              <NavLink to="/orders" className={navLinkClassName}>
                Orders
              </NavLink>
              <NavLink to="/schedule" className={navLinkClassName}>
                Schedule
              </NavLink>
              <NavLink to="/reroutes" className={navLinkClassName}>
                <span className="inline-flex items-center gap-1.5">
                  Reroutes
                  {waitingReroutes > 0 && (
                    <span
                      className={`tag tabular-nums ${tagTone.wait}`}
                      title={`${String(waitingReroutes)} waiting for review`}
                    >
                      {waitingReroutes}
                    </span>
                  )}
                </span>
              </NavLink>
            </nav>
          </div>
          <div className="flex items-center py-2">
            <SimulatedClock />
          </div>
        </div>
      </header>
      {isNetwork ? (
        <main className="relative flex-1">
          <PageErrorBoundary key={pathname}>
            <Outlet />
          </PageErrorBoundary>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-6xl px-4 py-8">
          <PageErrorBoundary key={pathname}>
            <Outlet />
          </PageErrorBoundary>
        </main>
      )}
    </div>
  );
}
