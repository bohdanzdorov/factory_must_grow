// Status colours shared by the map's markers and the site panel, so a machine has the same
// colour everywhere. Full class names, so Tailwind finds them.
import type { MachineStatus, SiteStatus } from '@factorymustgrow/shared';

// SVG fill of a machine's dot on the map.
export const machineDotFill: Record<MachineStatus, string> = {
  IDLE: 'fill-emerald-500',
  RUNNING: 'fill-blue-500',
  ERROR: 'fill-red-600',
  OFFLINE: 'fill-slate-400',
};

// The same colours for HTML elements, such as the legend.
export const machineDotBackground: Record<MachineStatus, string> = {
  IDLE: 'bg-emerald-500',
  RUNNING: 'bg-blue-500',
  ERROR: 'bg-red-600',
  OFFLINE: 'bg-slate-400',
};

export const machineBadgeColors: Record<MachineStatus, string> = {
  IDLE: 'bg-emerald-100 text-emerald-800',
  RUNNING: 'bg-blue-100 text-blue-800',
  ERROR: 'bg-red-100 text-red-800',
  OFFLINE: 'bg-slate-200 text-slate-700',
};

// SVG fill of a site's marker on the map.
export const siteMarkerFill: Record<SiteStatus, string> = {
  UP: 'fill-slate-800',
  DOWN: 'fill-red-600',
};

export const siteBadgeColors: Record<SiteStatus, string> = {
  UP: 'bg-emerald-100 text-emerald-800',
  DOWN: 'bg-red-100 text-red-800',
};
