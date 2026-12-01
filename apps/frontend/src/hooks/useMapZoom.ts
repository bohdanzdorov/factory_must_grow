// Zoom and pan for an SVG map: mouse wheel or pinch to zoom, drag to move. d3-zoom handles the
// gestures and only reports the resulting transform; React keeps rendering the SVG.
import { select } from 'd3-selection';
import {
  zoom,
  zoomIdentity,
  type D3ZoomEvent,
  type ZoomBehavior,
  type ZoomTransform,
} from 'd3-zoom';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Size } from './useElementSize';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
// How much one press of a zoom button zooms.
const BUTTON_STEP = 1.6;

export interface MapZoom {
  transform: ZoomTransform;
  zoomIn: () => void;
  zoomOut: () => void;
  // Back to the whole map.
  reset: () => void;
  // Shows exactly this view, as far as the map's limits allow.
  setTransform: (transform: ZoomTransform) => void;
}

export function useMapZoom(svgRef: RefObject<SVGSVGElement | null>, size: Size | null): MapZoom {
  const [transform, setCurrent] = useState<ZoomTransform>(zoomIdentity);
  const behaviorRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !size) return;

    const behavior = zoom<SVGSVGElement, unknown>()
      // Never smaller than the whole map, and never moved off it.
      .scaleExtent([MIN_ZOOM, MAX_ZOOM])
      .translateExtent([
        [0, 0],
        [size.width, size.height],
      ])
      .on('zoom', (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
        setCurrent(event.transform);
      });
    const selection = select(svg);
    selection.call(behavior);
    // No double-click zoom: a click on the map closes the site panel, so the first click of a
    // double-click would close it before the zoom.
    selection.on('dblclick.zoom', null);
    behaviorRef.current = behavior;

    return () => {
      selection.on('.zoom', null);
      behaviorRef.current = null;
    };
  }, [svgRef, size]);

  // Zoom buttons work around the map's centre.
  const scaleBy = useCallback(
    (factor: number) => {
      const svg = svgRef.current;
      if (svg && behaviorRef.current) behaviorRef.current.scaleBy(select(svg), factor);
    },
    [svgRef],
  );

  const setTransform = useCallback(
    (next: ZoomTransform) => {
      const svg = svgRef.current;
      const behavior = behaviorRef.current;
      if (!svg || !behavior) return;
      // d3-zoom keeps gestures and scaleBy inside the map's limits, but not a transform set
      // directly, so it is held in here. The visible area is the whole map, the same as the
      // translate extent.
      const extent = behavior.translateExtent();
      behavior.transform(select(svg), behavior.constrain()(next, extent, extent));
    },
    [svgRef],
  );

  return {
    transform,
    zoomIn: useCallback(() => {
      scaleBy(BUTTON_STEP);
    }, [scaleBy]),
    zoomOut: useCallback(() => {
      scaleBy(1 / BUTTON_STEP);
    }, [scaleBy]),
    reset: useCallback(() => {
      setTransform(zoomIdentity);
    }, [setTransform]),
    setTransform,
  };
}
