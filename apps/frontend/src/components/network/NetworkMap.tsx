// The network as a map, drawn like a chart: latitude and longitude lines over the sea, the
// countries the network ships to tinted, and each site a marker showing its machines' live
// status. Plain SVG rendered by React; d3-geo only does
// the projection maths, and d3-zoom only tracks zoom and pan.
//
// Zooming scales the countries but not the markers: a marker is placed at its zoomed
// position and keeps its size, so it stays readable and easy to click at any zoom.
import type { Machine, MachineStatus, Site } from '@factorymustgrow/shared';
import { geoGraticule10, geoPath, type GeoProjection } from 'd3-geo';
import { zoomIdentity, type ZoomTransform } from 'd3-zoom';
import { memo, useEffect, useMemo, useRef } from 'react';
import { useCountries } from '../../hooks/useCountries';
import { useElementSize, type Size } from '../../hooks/useElementSize';
import { MAX_ZOOM, MIN_ZOOM, useMapZoom, type MapZoom } from '../../hooks/useMapZoom';
import { machineStatusLabels } from '../../lib/format';
import { createProjection, numericCountryCode } from '../../lib/geo';
import { machineTone, toneBackground } from '../../lib/tones';
import { ErrorMessage } from '../general/ErrorMessage';
import { SiteMarker } from './SiteMarker';

interface Props {
  sites: Site[];
  machines: Machine[];
  destinations: string[];
  selectedSiteId: string | null;
  onSelectSite: (siteId: string | null) => void;
}

export function NetworkMap({ sites, machines, destinations, selectedSiteId, onSelectSite }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const size = useElementSize(containerRef);
  const mapZoom = useMapZoom(svgRef, size);
  const { transform } = mapZoom;
  const countries = useCountries();

  // The projection depends only on the map's size, so polling never recomputes it or the
  // country outlines.
  const projection = useMemo(
    () => (size ? createProjection(size.width, size.height) : null),
    [size],
  );

  // When the map changes size (the site panel opens or closes), the projection is refitted
  // and the zoomed view would jump. Move the view so it keeps showing the same place.
  const selectedSite = sites.find((site) => site.id === selectedSiteId);
  const focusLongitude = selectedSite?.longitude;
  const focusLatitude = selectedSite?.latitude;
  const previousView = useRef<MapView | null>(null);
  const { setTransform } = mapZoom;
  useEffect(() => {
    if (!projection || !size || !svgRef.current) return;
    const before = previousView.current;
    // Selecting a site also runs this; only a new projection (a new size) moves the view.
    if (before?.projection === projection) return;
    previousView.current = { projection, size };
    if (!before) return;
    const focus: [number, number] | null =
      focusLongitude === undefined || focusLatitude === undefined
        ? null
        : [focusLongitude, focusLatitude];
    const next = viewAfterResize(
      currentTransform(svgRef.current),
      before,
      { projection, size },
      focus,
    );
    if (next) setTransform(next);
  }, [projection, size, setTransform, focusLongitude, focusLatitude]);

  const countryPaths = useMemo(() => {
    if (!projection || !countries.data) return [];
    const path = geoPath(projection);
    return countries.data.map((country) => ({
      // A few disputed territories (Kosovo, Northern Cyprus, Somaliland) have no code.
      id: country.id === undefined ? null : String(country.id),
      name: country.properties.name,
      d: path(country) ?? '',
    }));
  }, [projection, countries.data]);

  // A line every 10° of latitude and longitude, drawn under the countries.
  const graticulePath = useMemo(
    () => (projection ? (geoPath(projection)(geoGraticule10()) ?? '') : ''),
    [projection],
  );

  const highlighted = useMemo(
    () => new Set(destinations.map(numericCountryCode).filter((code) => code !== undefined)),
    [destinations],
  );

  const machinesBySite = useMemo(() => {
    const bySite = new Map<string, Machine[]>();
    for (const machine of machines) {
      bySite.set(machine.siteId, [...(bySite.get(machine.siteId) ?? []), machine]);
    }
    return bySite;
  }, [machines]);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-paper">
      {size && projection && (
        <svg
          ref={svgRef}
          width={size.width}
          height={size.height}
          className="block cursor-grab active:cursor-grabbing"
          onClick={() => {
            // d3-zoom swallows the click that ends a drag, so moving the map keeps the panel open.
            onSelectSite(null);
          }}
        >
          <g transform={transform.toString()}>
            <path
              d={graticulePath}
              className="fill-none stroke-ink/20"
              strokeWidth={0.75}
              vectorEffect="non-scaling-stroke"
            />
            <CountryShapes countries={countryPaths} highlighted={highlighted} />
          </g>
          <g>
            {sites.map((site) => {
              const point = projection([site.longitude, site.latitude]);
              if (!point) return null;
              return (
                <SiteMarker
                  key={site.id}
                  site={site}
                  machines={machinesBySite.get(site.id) ?? []}
                  x={transform.applyX(point[0])}
                  y={transform.applyY(point[1])}
                  selected={site.id === selectedSiteId}
                  onSelect={() => {
                    onSelectSite(site.id);
                  }}
                />
              );
            })}
          </g>
        </svg>
      )}
      {countries.error && (
        <div className="absolute top-4 right-16">
          <ErrorMessage error={countries.error} />
        </div>
      )}
      <ZoomControls mapZoom={mapZoom} />
      <MapLegend />
    </div>
  );
}

interface MapView {
  projection: GeoProjection;
  size: Size;
}

// d3-zoom keeps the current transform on the element; reading it there (not from React state)
// gives the latest one even mid-gesture.
function currentTransform(svg: SVGSVGElement): ZoomTransform {
  return (svg as SVGSVGElement & { __zoom?: ZoomTransform }).__zoom ?? zoomIdentity;
}

// Where to look after the map changed from `before` to `after`: the same zoom, with the place
// that was in the middle still in the middle. If a site is selected and that would leave it
// out of view, the view centres on the site instead. Null when the whole map is shown: the
// refitted projection already shows the whole map again.
function viewAfterResize(
  transform: ZoomTransform,
  before: MapView,
  after: MapView,
  focus: [number, number] | null,
): ZoomTransform | null {
  if (transform.k === 1 && transform.x === 0 && transform.y === 0) return null;

  const centredOn = (place: [number, number]): ZoomTransform | null => {
    const point = after.projection(place);
    if (!point) return null;
    return zoomIdentity
      .translate(after.size.width / 2, after.size.height / 2)
      .scale(transform.k)
      .translate(-point[0], -point[1]);
  };

  const middle = before.projection.invert?.(
    transform.invert([before.size.width / 2, before.size.height / 2]),
  );
  const next = middle ? centredOn(middle) : null;
  if (!next || !focus) return next;

  const focusPoint = after.projection(focus);
  if (!focusPoint) return next;
  const [x, y] = next.apply(focusPoint);
  const margin = 40;
  const inView =
    x >= margin && x <= after.size.width - margin && y >= margin && y <= after.size.height - margin;
  return inView ? next : (centredOn(focus) ?? next);
}

interface CountryShape {
  id: string | null;
  name: string;
  d: string;
}

// Memoised, so a zoom or pan (which re-renders the map many times a second) doesn't
// re-render 177 country paths: only the transform on the group around them changes.
const CountryShapes = memo(function CountryShapes({
  countries,
  highlighted,
}: {
  countries: CountryShape[];
  highlighted: Set<string>;
}) {
  return countries.map((country) => {
    const shipsHere = country.id !== null && highlighted.has(country.id);
    return (
      <path
        key={country.id ?? country.name}
        d={country.d}
        className={shipsHere ? 'fill-run-wash stroke-run/70' : 'fill-sheet stroke-ink/35'}
        strokeWidth={shipsHere ? 1 : 0.6}
        // Borders stay hairlines however far the map is zoomed.
        vectorEffect="non-scaling-stroke"
      >
        <title>{country.name}</title>
      </path>
    );
  });
});

const ZOOM_BUTTON_CLASS_NAME =
  'flex h-8 w-8 items-center justify-center text-lg leading-none text-ink hover:enabled:bg-paper disabled:text-ink-faint';

function ZoomControls({ mapZoom }: { mapZoom: MapZoom }) {
  const scale = mapZoom.transform.k;

  return (
    <div className="sheet absolute top-4 right-4 flex flex-col divide-y divide-ink/30">
      <button
        type="button"
        onClick={mapZoom.zoomIn}
        disabled={scale >= MAX_ZOOM}
        aria-label="Zoom in"
        title="Zoom in (or scroll)"
        className={ZOOM_BUTTON_CLASS_NAME}
      >
        +
      </button>
      <button
        type="button"
        onClick={mapZoom.zoomOut}
        disabled={scale <= MIN_ZOOM}
        aria-label="Zoom out"
        title="Zoom out (or scroll)"
        className={ZOOM_BUTTON_CLASS_NAME}
      >
        −
      </button>
      <button
        type="button"
        onClick={mapZoom.reset}
        disabled={scale <= MIN_ZOOM && mapZoom.transform.x === 0 && mapZoom.transform.y === 0}
        aria-label="Show the whole network"
        title="Show the whole network"
        className={`${ZOOM_BUTTON_CLASS_NAME} text-sm`}
      >
        ⤢
      </button>
    </div>
  );
}

const LEGEND_STATUSES: MachineStatus[] = ['IDLE', 'RUNNING', 'ERROR', 'OFFLINE'];

function MapLegend() {
  return (
    <div className="sheet absolute bottom-4 left-4 space-y-2 px-3 py-2 text-xs">
      <div className="label">Legend</div>
      <div className="flex items-center gap-2">
        <span className="inline-block h-3 w-4 border border-run/70 bg-run-wash" />
        Country we ship to
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-ink-muted">Machines:</span>
        {LEGEND_STATUSES.map((status) => (
          <span key={status} className="flex items-center gap-1">
            <span className={`inline-block h-2 w-2 ${toneBackground[machineTone[status]]}`} />
            {machineStatusLabels[status]}
          </span>
        ))}
      </div>
    </div>
  );
}
