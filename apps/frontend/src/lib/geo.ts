// Map geometry for the network page: which part of the world is shown, how it is projected,
// and how the API's country codes match the map's countries.
import { geoMercator, type GeoProjection } from 'd3-geo';
import type { MultiPoint } from 'geojson';

// The area that must always be visible: the continental US to eastern Ukraine, so every site
// and destination fits. Given as points along its southern and northern edges.
const FRAME_WEST = -125;
const FRAME_EAST = 42;
const FRAME_SOUTH = 24;
const FRAME_NORTH = 61;

const frame: MultiPoint = {
  type: 'MultiPoint',
  coordinates: Array.from(
    { length: 35 },
    (_, i) => FRAME_WEST + (i * (FRAME_EAST - FRAME_WEST)) / 34,
  ).flatMap((longitude) => [
    [longitude, FRAME_SOUTH],
    [longitude, FRAME_NORTH],
  ]),
};

// Space between the frame and the edge of the map, in pixels.
const PADDING = 32;

// Mercator, centred between the frame's west and east edges. Every country stays upright,
// which matters on a map this wide: a conic projection (the textbook choice for mid-latitudes)
// tilts the US by about 40° and squeezes Europe, where all the sites are. Mercator's growth
// towards the poles is mild between 24° and 61°. Fitted to the frame for a map of
// `width` × `height` pixels; anything outside the map is clipped.
export function createProjection(width: number, height: number): GeoProjection {
  return geoMercator()
    .rotate([-(FRAME_WEST + FRAME_EAST) / 2, 0])
    .fitExtent(
      [
        [PADDING, PADDING],
        [Math.max(PADDING + 1, width - PADDING), Math.max(PADDING + 1, height - PADDING)],
      ],
      frame,
    )
    .clipExtent([
      [0, 0],
      [width, height],
    ]);
}

// The map data (world-atlas) identifies countries by their ISO 3166-1 numeric code; the API
// uses the two-letter code. Only the countries the network ships to are needed; a destination
// missing here is simply not highlighted.
const NUMERIC_BY_ALPHA2: Record<string, string> = {
  DE: '276',
  FR: '250',
  GB: '826',
  UA: '804',
  US: '840',
};

export function numericCountryCode(alpha2: string): string | undefined {
  return NUMERIC_BY_ALPHA2[alpha2.toUpperCase()];
}
