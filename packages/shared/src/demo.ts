import { z } from 'zod';
import { ClockStateSchema } from './clock.js';

// Response of POST /api/demo/reset: every table holds the seed again, and the simulated clock
// started over at the real time.
export const DemoResetResultSchema = z.object({
  clock: ClockStateSchema,
});
export type DemoResetResult = z.infer<typeof DemoResetResultSchema>;
