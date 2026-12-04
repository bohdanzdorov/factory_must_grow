import { NavLink, Outlet, useMatch } from 'react-router';
import { useReroutes } from '../../api/queries';
import { SimulatedClock } from './SimulatedClock';

const navLinkClassName = ({ isActive }: { isActive: boolean }) =>
  isActive ? 'font-medium text-slate-900' : 'text-slate-500 hover:text-slate-900';

// The frame around every page: the header with navigation and the simulated clock.
// The network map (the home page) fills the rest of the window; other pages are centred.
export function Layout() {
  const isNetwork = useMatch({ path: '/', end: true }) !== null;
  const waitingReroutes = useReroutes().data?.length ?? 0;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div
          className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 ${isNetwork ? '' : 'mx-auto max-w-6xl'}`}
        >
          <div className="flex items-center gap-6">
            <span className="font-semibold tracking-tight">Factory Must Grow</span>
            <nav className="flex gap-4 text-sm">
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
                      className="rounded-full bg-amber-500 px-1.5 text-xs leading-5 font-semibold text-white tabular-nums"
                      title={`${String(waitingReroutes)} waiting for review`}
                    >
                      {waitingReroutes}
                    </span>
                  )}
                </span>
              </NavLink>
            </nav>
          </div>
          <SimulatedClock />
        </div>
      </header>
      {isNetwork ? (
        <main className="relative flex-1">
          <Outlet />
        </main>
      ) : (
        <main className="mx-auto w-full max-w-6xl px-4 py-6">
          <Outlet />
        </main>
      )}
    </div>
  );
}
