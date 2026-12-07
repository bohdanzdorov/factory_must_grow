// Every status's colour, in one place, so a status looks the same on every screen. A status
// gets one of a few tones; each tone is a colour from index.css. Full class names, so Tailwind
// finds them.
import type {
  JobStatus,
  MachineStatus,
  OrderStatus,
  RoutingDecisionStatus,
  SiteStatus,
} from '@factorymustgrow/shared';

// run: working now. ok: fine, or done. fault: broken or lost. wait: needs an operator.
// off: out of play. ink: nothing to flag.
export type Tone = 'run' | 'ok' | 'fault' | 'wait' | 'off' | 'ink';

// A status tag's outline, wash and text.
export const tagTone: Record<Tone, string> = {
  run: 'border-run/50 bg-run-wash text-run',
  ok: 'border-ok/50 bg-ok-wash text-ok',
  fault: 'border-fault/60 bg-fault-wash text-fault',
  wait: 'border-wait/50 bg-wait-wash text-wait',
  off: 'border-off/40 bg-off-wash text-off',
  ink: 'border-ink/40 bg-sheet text-ink',
};

// A dot or square on the map (SVG).
export const toneFill: Record<Tone, string> = {
  run: 'fill-run',
  ok: 'fill-ok',
  fault: 'fill-fault',
  wait: 'fill-wait',
  off: 'fill-off',
  ink: 'fill-ink',
};

// The same colours for HTML elements, such as the map's legend.
export const toneBackground: Record<Tone, string> = {
  run: 'bg-run',
  ok: 'bg-ok',
  fault: 'bg-fault',
  wait: 'bg-wait',
  off: 'bg-off',
  ink: 'bg-ink',
};

export const machineTone: Record<MachineStatus, Tone> = {
  IDLE: 'ok',
  RUNNING: 'run',
  ERROR: 'fault',
  OFFLINE: 'off',
};

// A symbol beside a machine's status, so it reads without colour too.
export const machineSymbol: Record<MachineStatus, string> = {
  IDLE: '○',
  RUNNING: '●',
  ERROR: '✕',
  OFFLINE: '–',
};

export const siteTone: Record<SiteStatus, Tone> = {
  UP: 'ok',
  DOWN: 'fault',
};

export const jobTone: Record<JobStatus, Tone> = {
  PLANNED: 'ink',
  RUNNING: 'run',
  COMPLETE: 'ok',
  RELEASED: 'fault',
  CANCELLED: 'off',
};

export const orderTone: Record<OrderStatus, Tone> = {
  DRAFT: 'off',
  ROUTED: 'wait',
  APPROVED: 'ink',
  IN_PRODUCTION: 'run',
  COMPLETE: 'ok',
  BLOCKED: 'fault',
  REROUTE_PENDING: 'wait',
};

export const decisionTone: Record<RoutingDecisionStatus, Tone> = {
  PROPOSED: 'wait',
  APPROVED: 'ok',
  REJECTED: 'off',
  EXPIRED: 'off',
  SUPERSEDED: 'off',
  NO_ELIGIBLE_MACHINE: 'fault',
};
