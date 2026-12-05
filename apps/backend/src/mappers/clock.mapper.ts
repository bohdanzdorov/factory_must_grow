import type { ClockState } from '@factorymustgrow/shared';
import type { Clock } from '../domain/clock.js';

export function toClockState(clock: Clock): ClockState {
  return { now: clock.now().toISOString(), scale: clock.scale };
}
