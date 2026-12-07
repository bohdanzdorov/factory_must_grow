// One site on the map, drawn like a survey point: crosshairs around a ring (filled vermilion
// when the site is down), the site's name above, a row of small squares below, one per machine
// coloured by its live status. The selected site also shows its coordinates.
import type { Machine, Site } from '@factorymustgrow/shared';
import { machineStatusLabels, siteStatusLabels } from '../../lib/format';
import { machineTone, toneFill } from '../../lib/tones';

const MACHINE_SQUARE_SIZE = 7;
const MACHINE_SQUARE_GAP = 11;

interface Props {
  site: Site;
  machines: Machine[];
  x: number;
  y: number;
  selected: boolean;
  onSelect: () => void;
}

export function SiteMarker({ site, machines, x, y, selected, onSelect }: Props) {
  const firstSquareX = -((machines.length - 1) * MACHINE_SQUARE_GAP) / 2;
  const down = site.status === 'DOWN';

  return (
    <g
      transform={`translate(${String(x)} ${String(y)})`}
      role="button"
      tabIndex={0}
      aria-label={`${site.name}, ${siteStatusLabels[site.status]}`}
      aria-pressed={selected}
      className="group cursor-pointer outline-none"
      onClick={(event) => {
        // A click on the map's background closes the panel; this one must not reach it.
        event.stopPropagation();
        onSelect();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      {/* A larger invisible circle makes the marker easier to hit. */}
      <circle r={24} className="fill-transparent" />
      {/* A browser draws no usable focus outline around an SVG group, so the marker draws its
          own ring when reached with the keyboard. */}
      <circle
        r={22}
        className="hidden fill-none stroke-run group-focus-visible:inline"
        strokeWidth={2}
      />

      {selected && (
        <circle
          r={17}
          className="turning fill-run/10 stroke-run"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
      )}

      <g className={down ? 'stroke-fault' : 'stroke-ink'} strokeWidth={1.25}>
        <line x1={-13} x2={-7} />
        <line x1={7} x2={13} />
        <line y1={-13} y2={-7} />
        <line y1={7} y2={13} />
      </g>
      {down && <circle r={5} className="alarm fill-none stroke-fault" strokeWidth={1.5} />}
      <circle
        r={5}
        className={down ? 'fill-fault stroke-fault' : 'fill-sheet stroke-ink'}
        strokeWidth={1.5}
      />
      {!down && <circle r={1.5} className="fill-ink" />}

      <text
        y={-20}
        textAnchor="middle"
        className="fill-ink stroke-paper text-[13px] font-semibold"
        strokeWidth={3}
        paintOrder="stroke"
      >
        {site.name}
      </text>

      {machines.map((machine, index) => (
        <rect
          key={machine.id}
          x={firstSquareX + index * MACHINE_SQUARE_GAP - MACHINE_SQUARE_SIZE / 2}
          y={18}
          width={MACHINE_SQUARE_SIZE}
          height={MACHINE_SQUARE_SIZE}
          className={`${toneFill[machineTone[machine.status]]} stroke-sheet`}
          strokeWidth={1}
        >
          <title>{`${machine.id}: ${machineStatusLabels[machine.status]}`}</title>
        </rect>
      ))}

      {selected && (
        <text
          y={38}
          textAnchor="middle"
          className="fill-ink-muted stroke-paper font-mono text-[9.5px]"
          strokeWidth={3}
          paintOrder="stroke"
          aria-hidden
        >
          {formatCoordinates(site.latitude, site.longitude)}
        </text>
      )}
    </g>
  );
}

// Such as 53.55°N 9.99°E.
function formatCoordinates(latitude: number, longitude: number): string {
  const part = (value: number, positive: string, negative: string) =>
    `${Math.abs(value).toFixed(2)}°${value >= 0 ? positive : negative}`;
  return `${part(latitude, 'N', 'S')} ${part(longitude, 'E', 'W')}`;
}
