// Putting the demo back where it starts: the seed's data, with every machine told to reset,
// and a clock started over at the real time. See "Demo reset" in docs/design-decisions.md.
import type { DemoResetResult } from '@factorymustgrow/shared';
import { withBackgroundTasksPaused } from '../background/tasks.js';
import { createAppClock, setClock } from '../config/clock.js';
import { transaction } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { HttpError } from '../errors/http-error.js';
import { toClockState } from '../mappers/clock.mapper.js';

// True while a reset runs, so a second request at the same moment is turned away.
let resetRunning = false;

// Replaces all data with the seed and starts the clock over, in this process. Seeding from
// another process (`npm run db:seed`) can't do that while the API runs: its clock starts at
// the real time, behind the API's, so the seed's deadlines would be too close or past.
//
// - The background loops pause meanwhile, so the dispatcher can't send a job that is about to
//   be deleted, say.
// - The seed gives every machine a RESET command (models/seed.model.ts), so simulators still
//   running deleted jobs stop them and come back IDLE.
// - The new clock is used for the seed's times, but only becomes the app's clock once the
//   seed is saved, so a failed reset leaves both the data and the clock as they were.
export async function resetToSeed(): Promise<DemoResetResult> {
  if (!env.DEMO_RESET_ENABLED) {
    throw new HttpError(
      404,
      'The demo reset is turned off. Set DEMO_RESET_ENABLED=true to allow it.',
    );
  }
  if (resetRunning) {
    throw new HttpError(409, 'A demo reset is already running.');
  }

  resetRunning = true;
  try {
    return await withBackgroundTasksPaused(async () => {
      const clock = createAppClock();

      const now = clock.now();
      await transaction((tx) => tx.seed.replaceAll(now));

      setClock(clock);
      logger.info(
        { now: clock.now().toISOString() },
        'Demo reset: seed loaded, clock started over',
      );
      return { clock: toClockState(clock) };
    });
  } finally {
    resetRunning = false;
  }
}
