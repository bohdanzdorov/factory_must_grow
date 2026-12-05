// Replaces all data with the seed in src/seed/seed-data.ts. Run with `npm run db:seed`, while
// the API is stopped: a running API's clock is ahead of this process's, so use
// `POST /api/demo/reset` then (see "Demo reset" in docs/design-decisions.md).
//
// The API container runs it with --allow-production on every start, because its simulated
// clock starts over with the API and the old data would no longer match it (see "Containers"
// in docs/design-decisions.md).
import { parseArgs } from 'node:util';
import { getClock } from '../src/config/clock.js';
import { transaction } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { machines, orders, sites } from '../src/seed/seed-data.js';

const { values } = parseArgs({
  options: { 'allow-production': { type: 'boolean' } },
  strict: true,
});

// Seeding deletes everything first, so production needs the flag, which only the container's
// start command passes.
if (env.NODE_ENV === 'production' && values['allow-production'] !== true) {
  console.error('Refusing to seed: NODE_ENV is production, and seeding deletes all data.');
  process.exit(1);
}

try {
  // Simulated time; it equals real time here, because the clock starts with this process.
  const now = getClock().now();
  await transaction((tx) => tx.seed.replaceAll(now));

  console.log(
    `Seeded ${String(sites.length)} sites, ${String(machines.length)} machines and ${String(orders.length)} orders.`,
  );
} finally {
  await prisma.$disconnect();
}
