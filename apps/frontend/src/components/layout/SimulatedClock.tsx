import { useSimulatedTime } from '../../hooks/useSimulatedTime';
import { formatDateTime } from '../../lib/format';

// The simulated clock in the header, like a readout: a label over the time, and the speed.
export function SimulatedClock() {
  const time = useSimulatedTime();

  return (
    <div
      className="flex items-center gap-3 border-l border-ink/30 pl-4"
      title="All times in the app are simulated"
    >
      <div className="leading-tight">
        <div className="font-mono text-[10px] tracking-[0.12em] text-ink-muted uppercase">
          Simulated time
        </div>
        {time ? (
          <div className="font-mono text-sm font-medium tabular-nums">
            {formatDateTime(new Date(time.now).toISOString())}
          </div>
        ) : (
          <div className="font-mono text-sm text-ink-muted">Connecting…</div>
        )}
      </div>
      {time && (
        <span className="tag border-ink/40 text-ink" title="Simulation speed">
          {time.scale}×
        </span>
      )}
    </div>
  );
}
