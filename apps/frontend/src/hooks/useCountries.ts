// Country outlines for the network map, from the world-atlas package (Natural Earth, 1:110m,
// about 100 KB). Served as a separate file and fetched once, so pages without the map don't
// load it.
import { useQuery } from '@tanstack/react-query';
import { geoContains } from 'd3-geo';
import type { Feature, FeatureCollection, Geometry, MultiPolygon } from 'geojson';
import { feature, merge } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import atlasUrl from 'world-atlas/countries-110m.json?url';

export type Country = Feature<Geometry, { name: string }>;

type Atlas = Topology<{ countries: GeometryCollection<{ name: string }> }>;

// ISO 3166-1 numeric codes, as world-atlas uses them.
const UKRAINE = '804';
const RUSSIA = '643';
// A point in Crimea (Simferopol), to find the Crimea polygon by.
const SIMFEROPOL: [number, number] = [34.1, 44.95];

async function loadCountries(): Promise<Country[]> {
  const response = await fetch(atlasUrl);
  if (!response.ok) {
    throw new Error(`Couldn't load the map (status ${String(response.status)})`);
  }
  const atlas = (await response.json()) as Atlas;
  const countries = feature(atlas, atlas.objects.countries) as FeatureCollection<
    Geometry,
    { name: string }
  >;

  return placeCrimeaInUkraine(atlas, countries.features);
}

// Natural Earth draws borders as they are controlled on the ground, so it puts Crimea inside
// Russia. Internationally Crimea is part of Ukraine (UN General Assembly resolution 68/262),
// and that is how this map shows it.
//
// In the data, Crimea is one separate polygon of Russia's shape. It is taken out of Russia and
// merged into Ukraine; merging on the topology (rather than adding the polygon) also removes
// the border line between them at the isthmus. If the data ever looks different, the
// countries are returned unchanged rather than guessed at.
function placeCrimeaInUkraine(atlas: Atlas, countries: Country[]): Country[] {
  const geometries = atlas.objects.countries.geometries;
  const ukraine = geometries.find((geometry) => String(geometry.id) === UKRAINE);
  const russia = geometries.find((geometry) => String(geometry.id) === RUSSIA);
  if (ukraine?.type !== 'Polygon' && ukraine?.type !== 'MultiPolygon') return countries;
  if (russia?.type !== 'MultiPolygon') return countries;

  // feature() keeps Russia's polygons in the same order as their arcs.
  const russiaShape = feature(atlas, russia).geometry;
  const crimeaIndex = russiaShape.coordinates.findIndex((polygon) =>
    geoContains({ type: 'Polygon', coordinates: polygon }, SIMFEROPOL),
  );
  const crimeaArcs = russia.arcs[crimeaIndex];
  if (crimeaArcs === undefined) return countries;

  const ukraineWithCrimea = merge(atlas, [ukraine, { type: 'Polygon', arcs: crimeaArcs }]);
  const russiaWithoutCrimea: MultiPolygon = {
    type: 'MultiPolygon',
    coordinates: russiaShape.coordinates.filter((_, index) => index !== crimeaIndex),
  };

  return countries.map((country) => {
    if (String(country.id) === UKRAINE) return { ...country, geometry: ukraineWithCrimea };
    if (String(country.id) === RUSSIA) return { ...country, geometry: russiaWithoutCrimea };
    return country;
  });
}

export function useCountries() {
  return useQuery({ queryKey: ['countries'], queryFn: loadCountries, staleTime: Infinity });
}
