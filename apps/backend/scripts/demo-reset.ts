// Puts the running demo back where it starts: npm run demo:reset [-- --api <url>]
// Calls POST /api/demo/reset, which reseeds and starts the clock over inside the API (see
// "Demo reset" in docs/design-decisions.md). Unlike `npm run db:seed`, it is meant for while
// the API runs. The API defaults to http://localhost:<PORT from apps/backend/.env>; for the
// Docker demo, pass --api http://localhost:8080.
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { DemoResetResultSchema, ErrorResponseSchema } from '@factorymustgrow/shared';

const REQUEST_TIMEOUT_MS = 30_000;

const { values } = parseArgs({ options: { api: { type: 'string' } }, strict: true });
const apiUrl = values.api ?? `http://localhost:${process.env.PORT ?? '4000'}`;
const url = new URL('/api/demo/reset', apiUrl);

let response: Response;
try {
  response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
} catch (err) {
  console.error(
    `Could not reach the API at ${apiUrl}: ${err instanceof Error ? err.message : String(err)}.\n` +
      'Is it running? For the Docker demo, pass --api http://localhost:8080.',
  );
  process.exit(1);
}

const body: unknown = await response.json().catch(() => undefined);
if (!response.ok) {
  const error = ErrorResponseSchema.safeParse(body);
  console.error(
    `The reset failed with ${String(response.status)}: ${
      error.success ? error.data.error.message : response.statusText
    }`,
  );
  process.exit(1);
}

const { clock } = DemoResetResultSchema.parse(body);
console.log(
  `Reset to the seed. Simulated time starts over at ${clock.now} (${String(clock.scale)}x real time); ` +
    'every machine resets with its next heartbeat.',
);
