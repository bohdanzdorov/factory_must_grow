import { createScaledClock, type Clock } from '../domain/clock.js';
import { env } from './env.js';

// Starts at the current real time when the process starts, so a restart moves simulated
// time back to now. Reseed after restarting if planned jobs end up far in the future.
let current: Clock = createAppClock();

// A new clock for the app, starting at the current real time. The demo reset starts one
// along with the seed (services/demo.service.ts).
export function createAppClock(): Clock {
  return createScaledClock(env.CLOCK_SCALE);
}

export function getClock(): Clock {
  return current;
}

// How long a working machine may go without a heartbeat, in simulated milliseconds. The
// timeout is set in real seconds and converted with the clock scale (10 s at 60x is 10
// simulated minutes), because lastHeartbeatAt is simulated time.
export function heartbeatTimeoutMs(): number {
  return env.HEARTBEAT_TIMEOUT_SECONDS * 1000 * current.scale;
}

// Replaces the clock. Called by the demo reset, and by tests.
export function setClock(clock: Clock): void {
  current = clock;
}
