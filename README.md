# Factory Must Grow

[![CI](https://github.com/bohdanzdorov/factory_must_grow/actions/workflows/ci.yml/badge.svg)](https://github.com/bohdanzdorov/factory_must_grow/actions/workflows/ci.yml)

Routes orders across a network of factories and stays correct when a machine fails: no double-booking, no lost jobs, and human approval for every routing decision.

> An independent personal project.

- **Routes every order to the best machine and explains why.** Each decision lists every machine with its timing, its rank, or the reason it was ruled out.
- **Nothing runs without an operator's approval**, including the new plan after a failure.
- **When a machine breaks or goes silent, its work moves.** The jobs are released, never deleted, and a new machine is proposed for each order.
- **A machine is never double-booked**, because the database itself refuses overlapping bookings, even when requests arrive at the same moment.

How it works, the rules it keeps, how it handles failures and what would change at scale: [docs/DESIGN.md](docs/DESIGN.md).

## Screenshots

**The network.** Each site shows a square per machine, coloured by its live status. Clicking a site opens its machines, their jobs (a running job shows how far along it is), and buttons to inject a failure or take the site down.

![The network map of Europe with the three sites, Hamburg, London and Kyiv. Hamburg's panel is open beside it: its lathe is running a job, 36% done, and one 5-axis mill is in Error.](docs/screenshots/network-map.png)

**A routing decision, waiting for approval.** The explanation says why this machine was chosen; the table lists every machine with its timing and rank, or the reason it was ruled out. Any other viable machine can be approved instead.

![The Impeller order, awaiting approval: proposed on LON-MILL5-1 with 14.1 days to spare, an approval countdown, and a table of every machine considered.](docs/screenshots/order-proposal.png)

**A reroute after a failure.** HAM-MILL5-1 failed while running Bracket housing. The job was released, not deleted, and a new machine is proposed, again waiting for an operator.

![The reroute review for Bracket housing: the released job that was booked on HAM-MILL5-1, and a new proposal on HAM-MILL5-2 with Approve and Reject buttons.](docs/screenshots/reroute-review.png)

**The schedule.** One row per machine. Running jobs are striped blue, the released job is hatched red on the failed machine, its replacement waits for approval on HAM-MILL5-2, and the dashed line is now.

![The schedule timeline for one day: running, planned, released and awaiting-approval jobs across the ten machines of the three sites.](docs/screenshots/schedule.png)

## Architecture

<!-- Source: docs/diagrams/architecture.mmd; after editing it, regenerate the image with `npm run docs:diagrams`. -->

![Architecture: the operator's browser talks to nginx, which passes /api requests to the Express API. Ten machine simulators send heartbeats and events to the API and get commands back. The API and its background loops share one PostgreSQL database.](docs/diagrams/architecture.svg)

- **web** serves the React operator UI and passes `/api` requests to the API, so the browser sees one address.
- **The API** routes orders, records approvals, and receives every machine's heartbeat (once a second) and events (job started, job completed, machine failure…). Commands for a machine (start a job, cancel it, fail, reset) go back in the answer to its heartbeat.
- **Background loops** in the same process start approved jobs when their time comes, mark silent machines offline, and reroute orders that lost their machine.
- **PostgreSQL** holds everything, including the commands waiting for each machine.
- **Each simulator** pretends to be one machine's controller, in its own container (its own process, in development). The API can't tell it from a real machine.

The demo runs on a simulated clock, 60 times faster than real time: one real second is one simulated minute.

Built with TypeScript throughout: Express 5, Prisma and PostgreSQL 17 on the backend, React 19 with Vite and TanStack Query in the UI, Zod schemas shared by every app, Vitest for tests, Docker Compose to run it all.

## Quick start

Requires Git and Docker Desktop, nothing else. Clone the repository and start everything with one command:

```bash
git clone https://github.com/bohdanzdorov/factory_must_grow.git
cd factory_must_grow
docker compose up --build -d --wait
```

The first build takes a few minutes. Then open **http://localhost:8080**. The network map shows three sites (Hamburg, London, Kyiv) and their ten machines, all idle.

It starts PostgreSQL, the API, the operator UI and one simulator per machine, loaded with the [seed data](docs/seed-data.md): 15 orders waiting to be routed.

Useful commands:

| To                                  | Run                                                                           |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| Start the demo over from the seed   | `docker compose restart api` (restarts the simulators too)                    |
| Take one machine offline, then back | `docker compose stop sim-ham-mill5-1`, `docker compose start sim-ham-mill5-1` |
| Stop everything                     | `docker compose down` (add `-v` to delete the database too)                   |

With Node.js installed, `npm run stack:up` and `npm run stack:down` start and stop the stack, and `npm run demo:reset -- --api http://localhost:8080` starts the demo over without restarting anything.

The stack uses the same database as the development setup below and replaces its data with the seed when it starts, so don't run both at once. See "Containers" in [the design notes](docs/design-decisions.md) for how it fits together.

## Demo: a machine fails and its work moves

About 10 minutes, all in the browser. Start from a fresh stack (or start it over with `docker compose restart api`).

1. **Route an order.** Open **Orders**, click **Bracket housing** (40 parts, 5-axis milling, shipped to Germany) and click **Route order**. It is proposed on **HAM-MILL5-1**, starting 2 simulated hours from now. The table below lists all ten machines: three more could make it (ranked by how much time they leave before the deadline), and six are ruled out as missing a capability.

2. **Approve it** with **Approve**, before the 2-minute countdown runs out. The order becomes **Approved**. (If the countdown runs out, the proposal expires and the order goes back to Draft; route it again.)

3. **Watch it start.** Open **Network** and click **Hamburg**. About 2 real minutes after routing, HAM-MILL5-1 turns **Running**, and so does its job. The job takes 8 real minutes (40 parts × 12 simulated minutes).

4. **Break the machine.** While it runs, click **Inject failure** on HAM-MILL5-1. Within a couple of seconds it shows **Error**, and Recent events lists the machine failure.

5. **Review the reroute.** The **Reroutes** link in the header now shows one waiting. Open it. The card shows the released job ("Was booked on HAM-MILL5-1 … It was taken off when that machine failed") and a new proposal on **HAM-MILL5-2**, whose explanation starts with "Machine HAM-MILL5-1 failed (ERROR)". In its table, HAM-MILL5-1 is now ruled out as unavailable. Click **Approve** (or **Approve instead** on another machine), again before its 2-minute countdown runs out.

6. **See it on the timeline.** Open **Schedule**. HAM-MILL5-1 shows the released job as a red striped bar, and HAM-MILL5-2 shows the new one. About 2 real minutes after the failure, the new job starts running on HAM-MILL5-2.

7. **Repair the machine.** Back on **Network**, in the Hamburg panel, click **Reset** on HAM-MILL5-1. It returns to **Idle** and can take work again.

**Other failures to try:**

- **A machine goes silent:** `docker compose stop sim-ham-mill5-2` stops its simulator. About 10 seconds later the machine is **Offline**, and any work it holds is rerouted the same way (after the demo above, the rerouted Bracket housing job, if it is still running). `docker compose start sim-ham-mill5-2` brings it back.
- **A whole site goes down:** in a site's panel, click **Take site down**. Every job there is moved to a machine at another site, each waiting for approval, or its order becomes **Blocked** if no machine elsewhere fits. **Bring site up** brings it back.
- **An order no machine can make:** route **Precision manifold** (no machine does both 5-axis milling and inspection) or **Express pin** (it can't reach the US in time). It becomes **Blocked**, with the reason for every machine.

## Development setup

Requires Node.js 22.13+ and Docker Desktop.

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/bohdanzdorov/factory_must_grow.git
   cd factory_must_grow
   npm install
   ```

2. Copy `apps/backend/.env.example` to `apps/backend/.env`, and `apps/simulator/.env.example` to `apps/simulator/.env`. The two `INGEST_TOKEN` values must match: it is the shared secret machines send with their heartbeats and events.

3. Generate the database client, start PostgreSQL (exposed on `localhost:5433`), apply migrations and load the [seed data](docs/seed-data.md):

   ```bash
   npm run db:generate
   npm run db:up
   npm run db:deploy
   npm run db:seed
   ```

   Seeding replaces all data. Run `npm run db:seed` only while the API is stopped. While it runs, reset to the seed through the API instead, which also starts its simulated clock over and resets every machine:

   ```bash
   npm run demo:reset
   ```

4. Start the API on `http://localhost:4000`:

   ```bash
   npm run dev
   ```

5. Check it at `http://localhost:4000/health`, or list the seeded sites at `http://localhost:4000/api/sites`.

6. In a second terminal, start the operator UI on `http://localhost:5173`:

   ```bash
   npm run dev:frontend
   ```

   The UI forwards `/api` requests to the API, so both must be running. All times shown are simulated (60× real time by default), so a proposal must be approved within about 2 real minutes.

7. In a third terminal, start a simulator for every machine:

   ```bash
   npm run sim:all
   ```

   It asks the API for its machines (waiting until the API is up) and starts one simulator process per machine; Ctrl+C stops them all. To run a single machine instead, for example to stop it on its own and watch it go OFFLINE, start it with a site and machine id from the [seed data](docs/seed-data.md):

   ```bash
   npm run sim -- --site HAM --machine HAM-MILL5-1
   ```

   A simulator sends a heartbeat every second, carries out the commands it gets back, and reports job and failure events. It reads simulated time from the API, so it can be started before or after it. It reads `SIM_API_URL` and `INGEST_TOKEN` from `apps/simulator/.env`; `--api <url>` overrides the URL, for both commands. Successful heartbeats are not logged by the API, so its log stays readable with many machines running.

   Machines start OFFLINE after seeding and come online with their first heartbeat, so routing only uses machines whose simulator is running.

The demo above works the same way at `http://localhost:5173`, **Inject failure** included. To make a machine go silent in development instead, start the machines one by one with `npm run sim` instead of `npm run sim:all` (`sim:all` runs them all in one terminal, so Ctrl+C stops all ten), then stop one with Ctrl+C in its own terminal.

## Running tests

With PostgreSQL running (`npm run db:up`):

```bash
npm test
```

Tests use a separate database, `factorymustgrow_test`, which they create and migrate automatically. Every table is emptied before each test, so your development data is never touched. To point tests at another database, set `TEST_DATABASE_URL`; its name must end in `_test`.

Use `npm run test:watch -w @factorymustgrow/backend` to rerun tests on every change. Test files live in `apps/backend/test/`. The simulator's tests (`apps/simulator/test/`) need no database; run them alone with `npm test -w @factorymustgrow/simulator`.

`npm run lint`, `npm run typecheck` and `npm run format:check` run the other checks, which CI also runs on every push.

## Repository layout

| Path              | Purpose                                   |
| ----------------- | ----------------------------------------- |
| `apps/backend`    | Express API, routing and failure handling |
| `apps/frontend`   | React operator UI                         |
| `apps/simulator`  | Machine simulator                         |
| `packages/shared` | Zod schemas and types shared by the apps  |
| `docs`            | Design notes                              |

## Read more

| To learn about                                         | Read                                                 |
| ------------------------------------------------------ | ---------------------------------------------------- |
| The rules, the failure model, trade-offs, scaling      | [docs/DESIGN.md](docs/DESIGN.md)                     |
| Every design decision, with its reasons and edge cases | [docs/design-decisions.md](docs/design-decisions.md) |
| Which test proves which situation                      | [docs/test-scenarios.md](docs/test-scenarios.md)     |
| The demo's sites, machines, orders and shipping times  | [docs/seed-data.md](docs/seed-data.md)               |
