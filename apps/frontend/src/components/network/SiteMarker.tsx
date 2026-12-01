// One site on the map: a dot coloured by the site's status, its name, and a row of small
// dots, one per machine, coloured by the machine's live status.
import type { Machine, Site } from '@factorymustgrow/shared';
import { machineStatusLabels, siteStatusLabels } from '../../lib/format';
import { machineDotFill, siteMarkerFill } from './status-colors';

const MACHINE_DOT_RADIUS = 4;
const MACHINE_DOT_GAP = 11;

interface Props {
  site: Site;
  machines: Machine[];
  x: number;
  y: number;
  selected: boolean;
  onSelect: () => void;
}

export function SiteMarker({ site, machines, x, y, selected, onSelect }: Props) {
  const firstDotX = -((machines.length - 1) * MACHINE_DOT_GAP) / 2;

  return (
    <g
      transform={`translate(${String(x)} ${String(y)})`}
      role="button"
      tabIndex={0}
      aria-label={`${site.name}, ${siteStatusLabels[site.status]}`}
      aria-pressed={selected}
      className="cursor-pointer outline-none"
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
      <circle r={22} className="fill-transparent" />
      {selected && <circle r={13} className="fill-blue-500/20 stroke-blue-600" strokeWidth={2} />}
      <circle r={7} className={`${siteMarkerFill[site.status]} stroke-white`} strokeWidth={2} />

      <text
        y={-14}
        textAnchor="middle"
        className="fill-slate-900 stroke-white text-[13px] font-semibold"
        strokeWidth={3}
        paintOrder="stroke"
      >
        {site.name}
      </text>

      {machines.map((machine, index) => (
        <circle
          key={machine.id}
          cx={firstDotX + index * MACHINE_DOT_GAP}
          cy={20}
          r={MACHINE_DOT_RADIUS}
          className={`${machineDotFill[machine.status]} stroke-white`}
          strokeWidth={1.5}
        >
          <title>{`${machine.id}: ${machineStatusLabels[machine.status]}`}</title>
        </circle>
      ))}
    </g>
  );
}
