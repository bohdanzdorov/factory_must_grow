import type { ClockState } from '@factorymustgrow/shared';
import { getClock } from '../config/clock.js';
import { toClockState } from '../mappers/clock.mapper.js';

export function getClockState(): ClockState {
  return toClockState(getClock());
}
