# Design decisions

The detailed reference: every design decision, with its reasons and edge cases. Start with [DESIGN.md](DESIGN.md), which gives the overview (business rules, failure model, trade-offs, scaling) and links back here. Test cases for these rules are in [test-scenarios.md](test-scenarios.md).

## Backend structure

Every request follows one path: **router → controller → service → models.**

| Folder         | Holds                                                                                                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routers/`     | One per controller: which URL calls which controller function                                                                                                                                     |
| `controllers/` | One per service: reads the request, validates it, calls the service                                                                                                                               |
| `services/`    | One per controller, only the logic for its endpoints. **A service never calls another service.**                                                                                                  |
| `operations/`  | Business steps shared by several services or background jobs (`propose-route.ts`, `machine-failure.ts`, `machine-recovery.ts`, `blocked-orders.ts`, `expire-proposal.ts`, `job-events.ts`)        |
| `background/`  | Work that runs on a timer, not from a request (`heartbeat-monitor.ts`, `dispatcher.ts`, the `loop.ts` that runs each, and `tasks.ts`, which starts every loop and pauses them for the demo reset) |
| `models/`      | One per database table. A service may use several, because one action can touch several tables. The one exception is `seed.model.ts`, which replaces every table's data with the seed             |
| `seed/`        | The seed's data (`seed-data.ts`), loaded by `seed.model.ts`; described in `docs/seed-data.md`                                                                                                     |
| `domain/`      | Pure logic with no database (routing, status rules, clock)                                                                                                                                        |
| `config/`      | Environment, logging, the database client, `transaction()` and `inBookingTransaction()`                                                                                                           |

## Schema

- Cycle times live in `MachineCapability`, with one row per machine and capability.
- Routing candidates live in `RoutingCandidate`, with one row per machine per decision. Values are a snapshot from when the decision was made.
- `Job` links to `RoutingDecision`, and the order is reached through the decision. The link is not unique, so one decision can own several jobs if order splitting is added later.
- An order can have many jobs over time. Its current job is worked out from job status.
- `seq` and `lastSeq` are `BigInt`.
- The orders table is named `orders`, because `order` is a reserved word in SQL.

## No double-booking (rule 1)

The database itself refuses to double-book a machine, so the rule holds even if application code is wrong or two requests arrive at the same moment. The `job` table is the reservation table: every active job holds its time slot.

- **`job_no_overlap`** is an exclusion constraint: no two jobs on the same machine may have overlapping `[planned_start, planned_end)` ranges. It uses the `btree_gist` extension and is written in hand-made SQL, because Prisma cannot describe it.
- **Only `PLANNED` and `RUNNING` jobs count.** Released, cancelled and complete jobs stay as history without blocking the slot. The list lives in two places, the constraint's `WHERE` clause and `ACTIVE_JOB_STATUSES` in `jobs.model.ts`, and they must match.
- **Ranges are half-open**, so a job may start exactly when another ends. Routing's gap search uses the same convention.
- **`job_planned_end_after_start`** requires a job to take some time, because a zero-length range overlaps nothing and would slip past the overlap check.
- The constraint also applies to updates, such as making a cancelled job active again.
- Prisma ignores both constraints: `prisma migrate dev` doesn't try to drop them, and the drift check still passes.
- **How the error arrives:** Prisma has no code of its own for it. It comes as a generic `PrismaClientKnownRequestError` (code `P2039`), with Postgres code `23P01` nested in `meta.driverAdapterError.cause`. `isJobOverlapError` in `errors/database-errors.ts` recognises it, so a collision can become a 409 instead of a 500.

## Status meanings

| Decision status       | Meaning                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `PROPOSED`            | Waiting for operator approval; its job holds a slot                                   |
| `APPROVED`            | Accepted by the operator                                                              |
| `REJECTED`            | Declined by the operator                                                              |
| `EXPIRED`             | Not approved by the job's `plannedStart`                                              |
| `SUPERSEDED`          | Replaced before approval: its machine failed, or the operator chose another candidate |
| `NO_ELIGIBLE_MACHINE` | Routing ran and found no machine; nothing to approve                                  |

| Job status  | Meaning                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| `PLANNED`   | Holds a slot on the machine                                                                                              |
| `RUNNING`   | In production                                                                                                            |
| `COMPLETE`  | Finished                                                                                                                 |
| `RELEASED`  | Approved work taken off its machine, because the machine failed or the job was stopped mid-run; kept as history          |
| `CANCELLED` | Never ran: its proposal was rejected, expired, or replaced (its machine failed, or the operator chose another candidate) |

## Routing

Implemented as a pure function, `routeOrder` in `apps/backend/src/domain/routing.ts`: it reads nothing from the database or the clock, so the same input always gives the same decision.

- Earliest start is the **earliest gap long enough for the job**, not the end of the last reservation as the plan says. This lets freed slots be reused.
- **No job starts before `now + approval window`.** The window is `APPROVAL_WINDOW_SECONDS` real seconds (default 120), converted to simulated time with the clock scale, so 120 simulated minutes at 60x. Without it, a proposal would expire while the operator reads it.
- **Production time** is quantity × the sum of the machine's cycle times for every required capability, because the operations run one after another.
- **Each machine gets the first rejection reason that applies**, in this order: rejected by the operator, missing a capability, site down, machine in `ERROR` or `OFFLINE`, no shipping route to the destination, misses the deadline. A machine that is `RUNNING` is still a candidate; its bookings decide when it is free.
- **Ranking:** most slack (deadline minus arrival), then the least loaded site, then machine id. Site load is the total booked minutes still ahead on the site's machines, so a 10-hour job counts more than a 10-minute one.
- Machines that miss the deadline keep their timing in the decision, so the explanation can say how late they would be.
- Machines already rejected for an order are excluded when that order is routed again, with the rejection reason `REJECTED_BY_OPERATOR`.
- A failed routing attempt still stores a decision with its candidates and reasons, using `NO_ELIGIBLE_MACHINE`.
- When a blocked order is retried **automatically** (by the blocked-order retry, after a failure or a recovery), a "no eligible machine" decision is stored only if the order's open decision isn't one already, so repeated retries don't fill its history with identical decisions. A decision that finds a machine is always stored. A manual retry through the API always stores its decision, because the operator asked for it.
- An order becomes `BLOCKED` when no single machine has every required capability, when every capable machine or site is unavailable, or when every remaining candidate misses the deadline.
- An order whose deadline can no longer be met stays `BLOCKED`, because editing orders is out of scope for v1.
- **v1 routes each order to a single machine** (rule 2). Splitting an order's operations across several machines is a possible extension, but it turns routing into scheduling a chain of jobs, with transfers between sites and failures mid-chain.

### Routing an order through the API

`POST /api/orders/:id/route` (in `services/routing.service.ts`, using `operations/propose-route.ts`) does everything in **one transaction**: lock the order, load the data, run `routeOrder`, save the decision with all candidates, book the job, and update the order. Either all of it is saved or none of it.

- **Only `DRAFT` and `BLOCKED` orders can be routed.** Any other status returns 409.
- **The order's row is locked** (`SELECT ... FOR UPDATE`) for the whole transaction, so two route requests for the same order run one after the other, and the second gets 409.
- **When two different orders grab the same slot,** the second job insert hits `job_no_overlap`, everything rolls back, and routing runs again with fresh data. After 5 attempts (one try plus 4 retries) the request returns 409, with nothing saved, and the order can simply be routed again.
- **The same clash can also arrive as a deadlock.** When two requests write conflicting jobs at practically the same instant, each waits for the other's unsaved job, and Postgres aborts one of them. Prisma reports this as `P2034` ("write conflict or deadlock"), not as an overlap. It is the same situation and is retried the same way: `isConcurrentBookingConflict` in `errors/database-errors.ts` covers both. Other errors are never retried. Before this was handled, these deadlocks surfaced as intermittent 500s in the stress tests; they were found by logging unhandled server errors during tests.
- **Concurrency is optimistic, and that has a cost under bursts.** Routing is deterministic, so requests that read the schedule at the same moment all pick the same slot, and each round only one of them wins. In a deliberate worst case (10 to 20 requests fired at exactly the same moment, W2-06), about half of the requests gave up with 409 (53 of 100 with 4 retries; the exact number varies with timing). No data was ever wrong. Operators clicking by hand rarely collide like this. If bursts become common, the alternative is to make routing requests take turns with a database advisory lock, keeping the constraint as a safety net (see "Trade-offs" and "What changes at 100 sites" in [DESIGN.md](DESIGN.md)).
- **Stress tests check the whole database, not just responses.** `test/concurrency.test.ts` routes, approves and rejects many orders at once over several rounds, then runs `findInconsistencies` (in `test/helpers/consistency.ts`): no overlapping active jobs, one booked job per proposal, one proposal per order waiting for approval, and every order's status matching its open decisions (see "An order's current decision" below), plus the failure and job rules added later. With the `job_no_overlap` constraint removed, every stress test fails with overlapping jobs.
- The lock and the constraint overlap for the common case: when two requests for one order compute the same slot, the second collides, retries, and then sees the order is `ROUTED`. The lock is still needed for a rarer timing, where the second request reads the order before the first commits but reads the bookings after. It would then pick a different free slot, and the order would be booked twice.
- The approval window is converted to simulated time here: `APPROVAL_WINDOW_SECONDS` × 1000 × the clock's scale.
- Transactions have an explicit timeout of 10 seconds and wait at most 5 seconds for a connection, instead of Prisma's defaults.
- Candidates store `arrival_at` as well as start and finish, so screens can show when each machine's parts would arrive.

## Proposals and approval

- Every proposal, including a reroute, books its slot immediately as a `PLANNED` job. The exclusion constraint then makes collisions impossible. The cost is that unapproved proposals hold machine time.
- The dispatcher only starts jobs whose decision is `APPROVED`.
- Approve only updates a decision that is still `PROPOSED`, so repeating it has no effect.
- A proposal still unapproved at its `plannedStart` becomes `EXPIRED`.
- When a proposal is rejected or expires, its job becomes `CANCELLED`, the order returns to `DRAFT`, and the slot is free immediately. Routing again is the operator's choice.
- Other jobs never move earlier or later to fill a gap, because their times were approved.

### Approving and rejecting through the API

`POST /api/decisions/:id/approve` and `POST /api/decisions/:id/reject` (in `services/decisions.service.ts`) work the same for first proposals and reroutes.

| Action                    | Decision                                                  | Job                                               | Order                                      |
| ------------------------- | --------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------ |
| Approve                   | `PROPOSED` → `APPROVED`                                   | stays `PLANNED`                                   | `ROUTED` or `REROUTE_PENDING` → `APPROVED` |
| Reject                    | `PROPOSED` → `REJECTED`, with the operator's reason       | `PLANNED` → `CANCELLED`                           | → `DRAFT`                                  |
| Approve too late          | `PROPOSED` → `EXPIRED`                                    | `PLANNED` → `CANCELLED`                           | → `DRAFT`                                  |
| Approve another candidate | `PROPOSED` → `SUPERSEDED`, plus a new `APPROVED` decision | `PLANNED` → `CANCELLED`, plus a new `PLANNED` job | `ROUTED` or `REROUTE_PENDING` → `APPROVED` |

- **Rejecting requires a reason** (1–500 characters), saved as `rejectionNote` on the decision. It is the operator's own words, separate from the machine-level rejection reasons on candidates.
- **Approving after the job's planned start has passed** expires the proposal on the spot and returns 409. The expiry is saved even though the request fails: the transaction returns an "expired" result, and the 409 is raised only after it commits. The dispatcher does the same for proposals nobody touches (see "Dispatcher").
- **Approval rechecks what it confirms.** It returns 409, and changes nothing, if the proposal has no booked (`PLANNED`) job, if the booked machine is now `ERROR` or `OFFLINE`, or if its site is `DOWN` (rule 3). The operator then rejects the proposal and routes the order again. A `RUNNING` machine is fine: it is only busy with other work.
- **Routing fails loudly** if it ever chose a machine without a time slot, instead of saving a proposal that books nothing.
- **Repeating the same action is harmless:** approving an approved decision, or rejecting a rejected one, returns 200 with the current state. The first rejection reason is kept. A conflicting action, such as approving a rejected decision, returns 409.
- **An order's current decision is its open one**: a decision no other decision replaces (no reroute points at it through `supersedesId`). Not simply the newest by `createdAt`: two decisions can be made in the same simulated millisecond, and then "newest" is a coin toss. After an approved reroute, an order has two `APPROVED` decisions: the original, whose job is now `RELEASED`, and the reroute that replaces it. Both are historically true, so neither is changed; screens show the open decision as current and the rest as history.
- **Two layers stop approve and reject from both winning:** the order row is locked for the whole transaction, and the decision only changes if its status is still the one that was read. Removing both lets a concurrent approve and reject both succeed; a test runs six such races at once to catch that.

### Approving another candidate

`POST /api/decisions/:id/approve-alternative` with `{ machineId }` approves a viable candidate of a proposal instead of the machine routing proposed, for first proposals and reroutes alike. Without it, getting rank 2 meant rejecting rank 1 and routing again, and the new proposal started later than rank 2 could have, because "now" had moved on.

- **It is saved as a new decision.** The new decision is `APPROVED`, with the same kind and a copy of the proposal's candidates, the chosen machine, and `supersedesId` pointing at the proposal. Its explanation says who chose what: "Operator chose LON-1 at LON (rank 2) instead of the proposed HAM-1: …". The proposal becomes `SUPERSEDED` and keeps its own explanation. Changing the proposal in place would have lost what routing recommended and why (rule 4). `REJECTED` was not used for the proposal: routing never proposes a rejected machine again for that order, and rank 1 was not refused, only passed over.
- **The new decision is the order's open one**, so if its machine fails later, the reroute links to it like any approved decision (see "Failure handling").
- **Only the proposed machine held a booking.** The candidates' times are a snapshot of what was free when routing ran. The chosen slot is booked as a new `PLANNED` job in the same transaction that cancels the proposal's job. If another order took the slot since, `job_no_overlap` fails, everything rolls back, and the operator gets 409 with the proposal unchanged and still approvable. It is not retried: a retry would mean routing again, which is the operator's choice.
- **The same checks as approving:** the decision must still be `PROPOSED` (409 otherwise); the chosen machine must not be `ERROR` or `OFFLINE` and its site must be `UP` (409); the chosen machine is locked first, as routing does, so a failure on it at the same moment finishes before the check. A proposal past its own `plannedStart` expires, exactly as approving it would. A chosen slot that has already started is refused (409) without expiring the proposal, which may still be approvable.
- **Only viable candidates:** the proposed machine itself, a machine routing ruled out (no rank), or a machine that is not a candidate gives 400.
- **Repeating the same choice is harmless:** if the proposal was already replaced by an `APPROVED` decision for the same machine, that decision is returned. A different choice after that gets 409, because the proposal is no longer `PROPOSED`.

### Reroute review

`GET /api/reroutes` (in `services/reroutes.service.ts`) lists every `REROUTE_PENDING` order with its open reroute proposal and the job its machine's failure released, for the operator's review screen. The proposal that expires first (its booked job starts soonest) comes first.

- **The released job** is found by following `supersedesId` back from the proposal to the nearest decision with a `RELEASED` job. Usually that is one step back, the approved decision whose machine failed. It is further back when a reroute found no machine at first, or when an earlier reroute's machine failed before approval. After an approved reroute fails too, the nearest one is the reroute's own job, which is the work actually lost. It is null when the failure only replaced a proposal nobody had approved.
- Orders and decisions are read in two queries; an order approved or rejected in between has no open proposal any more and is left out.
- **The screen** (`/reroutes`, `pages/ReroutesPage.tsx`) polls this list every 2 seconds, like every other screen. Each card shows the released job, then the proposal with its explanation, approve and reject, and an "Approve instead" button on each other viable candidate. The header's Reroutes link shows how many are waiting, and a proposed reroute job in the network map's site panel links to its card (`/reroutes#reroute-<orderId>`).
- **Every action on one order's proposal disables the others** (approve, approve instead, reject), through a shared TanStack Query mutation key, because they sit in different components. After any of them, the reroute list and the site queues reload straight away.

## Status changes

`domain/order-status.ts` lists every allowed status change, and the code checks it before saving. An impossible change, such as `COMPLETE` back to `DRAFT`, is never saved. What the caller sees depends on where it was attempted: a request from an operator gets 409; a machine event logs an error and changes nothing, because a failed event would be resent forever (see "Job events"); and failure handling stops with an error and rolls back, because it would mean a bug.

| Order status      | May become                                        | Triggered by                                                                                                 |
| ----------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `DRAFT`           | `ROUTED`, `BLOCKED`                               | Routing                                                                                                      |
| `BLOCKED`         | `ROUTED`, `REROUTE_PENDING`, `BLOCKED`            | Routed again, by hand or by the blocked-order retry: a first proposal, or a reroute after its machine failed |
| `ROUTED`          | `APPROVED`; `DRAFT`; `REROUTE_PENDING`, `BLOCKED` | Approve; reject or expire; proposed machine fails                                                            |
| `APPROVED`        | `IN_PRODUCTION`; `REROUTE_PENDING`, `BLOCKED`     | Job starts; machine fails                                                                                    |
| `IN_PRODUCTION`   | `COMPLETE`; `REROUTE_PENDING`, `BLOCKED`          | Job completes; machine fails mid-job                                                                         |
| `REROUTE_PENDING` | `APPROVED`; `DRAFT`; `REROUTE_PENDING`, `BLOCKED` | Approve; reject or expire; new machine fails too                                                             |
| `COMPLETE`        | nothing                                           | Final                                                                                                        |

A decision is decided exactly once: `PROPOSED` may become `APPROVED`, `REJECTED`, `EXPIRED` or `SUPERSEDED`, and every other decision status is final.

## Commands

- Commands not yet acknowledged are resent in heartbeat responses. The simulator ignores command ids it has already seen.
- **Every command has an event that confirms it** and makes it `ACKED`: `START_JOB` → `JOB_STARTED`, `FAIL` → `MACHINE_FAILURE`, `CANCEL_JOB` → `JOB_CANCELLED`, `RESET` → `MACHINE_RESET`. An event, not the next heartbeat, because events are deduplicated and ordered by `seq`, and they show up in the event log.
- A machine confirms a command even when it is already where the command wants it: `CANCEL_JOB` for a job it isn't running (it finished while the machine was offline, say), `RESET` while `IDLE`, `FAIL` while not `RUNNING`. Otherwise the command would never be acknowledged and would be resent forever.
- The exception is `START_JOB` on a busy machine: it waits, unconfirmed, until the machine is `IDLE`.
- When a machine fails, its open `START_JOB` commands become `CANCELLED`; other commands stay (see "Failure handling").
- The dispatcher waits until a machine is `IDLE` before starting its next job (see "Dispatcher").
- `MACHINE_RESET` is what brings an `ERROR` machine back (see "Recovery"), so recovery from a breakdown comes from an event that is safe to process twice, not from a heartbeat that happens to say `IDLE`.

## Dispatcher

A background loop (`background/dispatcher.ts`) runs every real second and turns approved plans into work. Each run does two things, in this order, in one transaction per proposal or per machine, so one item's trouble can't undo or hold up another's.

1. **Expire proposals nobody approved in time.** A `PROPOSED` decision whose job's `plannedStart` has come becomes `EXPIRED`, exactly as if Approve had been clicked too late (`operations/expire-proposal.ts`, shared by both). Expiry runs first, so an overdue proposal is never mistaken for work to start.
2. **Start due jobs.** For each machine, take its earliest job that is `PLANNED`, has an `APPROVED` decision and a `plannedStart` that has come, and queue a `START_JOB` with its `jobId`, `plannedStart` and `plannedEnd`. The next heartbeat carries the command to the machine. The job stays `PLANNED`: only `JOB_STARTED` proves the machine started it.

A `START_JOB` is queued only if:

| Check                                       | Why                                                                                                                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| The machine is `IDLE` and its site is `UP`  | A busy machine waits until it is free; a broken one gets no work                                                              |
| The machine has no open `START_JOB`         | It still shows `IDLE` until its `JOB_STARTED` arrives, so without this the next run would queue a second job beside the first |
| This job has never had a `START_JOB` queued | The same job is never started twice, even after its command was confirmed                                                     |

- **Approve and expiry at the same moment:** both lock the order, so one waits for the other, and whichever goes first wins. The second finds the decision no longer `PROPOSED`.
- **A failure at the same moment:** the dispatcher locks the machine's row and reads its status again before queuing. A failure in progress holds that row, so the dispatcher waits and then sees `ERROR` or `OFFLINE`. A failure that comes after waits for the dispatcher instead, and then cancels the `START_JOB` it queued. Either way, no `START_JOB` is left open on a failed machine.
- **A job whose `plannedStart` passed long ago** (the backend was down, or the previous job ran long) is started late anyway, with a warning in the log when it is more than 5 real seconds late. Nothing is lost; its deadline may suffer, and the operator sees it.
- A machine runs a job for its planned duration from when the command arrives, so a late start ends late. Later jobs on that machine wait for it to be `IDLE` rather than overlap.

## Events

- Only events use `seq`. Heartbeats do not, so a retried event cannot look stale because heartbeats moved the counter on.
- Events are sent in order.
- The simulator starts `seq` from `Date.now()`, so events after a restart are not treated as stale.
- Events for a job the machine doesn't have (another machine's, or an unknown id) are stored but change nothing.

### Job events

What `JOB_STARTED`, `JOB_COMPLETED` and `JOB_CANCELLED` do (`operations/job-events.ts`). Only the newest event from a machine is applied; duplicates and stale events stop before this.

| Event           | The job is…                  | Then                                                                     |
| --------------- | ---------------------------- | ------------------------------------------------------------------------ |
| `JOB_STARTED`   | `PLANNED`, decision approved | job `RUNNING`, order `IN_PRODUCTION`, machine `IDLE` → `RUNNING`         |
| `JOB_STARTED`   | `RELEASED` or `CANCELLED`    | a `CANCEL_JOB` is queued if none is open: the work is now elsewhere      |
| `JOB_COMPLETED` | `RUNNING`                    | job `COMPLETE`, order `COMPLETE`, machine `RUNNING` → `IDLE`             |
| `JOB_COMPLETED` | `PLANNED`, decision approved | the same, and its `START_JOB` is confirmed: its `JOB_STARTED` was stale  |
| `JOB_COMPLETED` | `RELEASED`                   | nothing: a late completion, and the job that counts is the new one       |
| `JOB_CANCELLED` | `RUNNING`                    | job `RELEASED`, order `BLOCKED` and rerouted, machine `RUNNING` → `IDLE` |
| `JOB_CANCELLED` | anything else                | nothing beyond confirming the `CANCEL_JOB`                               |

- **The machine becomes `RUNNING` with its job**, so the dispatcher sends its next job only after `JOB_COMPLETED` (see "Dispatcher").
- **A late completion changes nothing.** A machine that went silent mid-job may finish it anyway. By then its job is `RELEASED` and the order is rerouted, or already running on another machine; completing the old job would mark the order `COMPLETE` while the new machine is still making it.
- **A completion whose start was missed still counts.** It happens only when `JOB_STARTED` arrived after `JOB_COMPLETED` and was ignored as stale. The work is done, so the job counts as started and then completed, and its `START_JOB` is confirmed so it isn't resent forever.
- **A job the machine lost is rerouted too.** A simulator that restarts mid-job (faster than the heartbeat timeout), or stops before its `JOB_COMPLETED` is delivered, comes back `IDLE` with no job and never sends an event about the old one. So every heartbeat is compared with the job the backend thinks is `RUNNING` on that machine. The first heartbeat that doesn't report it records the time in `Machine.jobMissingSince`; one that reports it again clears it. If the job is still not reported 30 real seconds later (`LOST_JOB_GRACE_REAL_MS`, converted with the scale), it is handled like `JOB_CANCELLED` for a running job, with "Machine … stopped reporting job … before it finished" as the reason. The grace period is there because a heartbeat can arrive before a `JOB_COMPLETED` that is still being retried (see "Simulator"); the simulator's backoff reaches 5 s, so 30 s allows about 8 tries. A `jobMissingSince` later than now is from before a restart moved the clock back, and the grace period starts again from now.
- **A job stopped mid-run is rerouted.** `JOB_CANCELLED` for a job the backend thinks is running (a reset during the job, say) means the work is lost. The job is `RELEASED` and the order `BLOCKED` with "Job … was stopped on machine … before it finished.", and the blocked-order retry reroutes it, as after a failure.
- **No extra lock is needed.** The event already holds the machine's row (the stale check), and a failure of that machine, the only other thing that changes these jobs, needs that row too.
- **A surprising state is logged, not thrown.** If an order can't make the move (the state machine refuses it), nothing changes and an error is logged. Throwing would answer 500, and the machine would resend the event forever, with its later events stuck behind it.

### Duplicate and stale events (rules 6 and 7)

- **Duplicate:** an event whose `(machineId, eventId)` is already stored. It is a resend whose first attempt got through, so it is not processed again.
- **Stale:** a new event whose `seq` is lower than or equal to `Machine.lastSeq`, the highest `seq` processed for that machine. A newer event overtook it on the way, so its news is out of date. Equal counts as stale: two different events should never share a `seq`, and if they do, the second must not win.
- **Every event is two things: a receipt and news.** The receipt says "I received this command". The news says "this happened to the machine". A stale event's receipt is still true, so it acknowledges its command; its news is out of date, so it changes no state. Without the receipt, a command whose only confirmation arrived late would stay open and be resent forever, and the simulator, which skips commands it has already seen, would never confirm it again.
- **Stale events are stored, flagged `stale`**, not rejected. They stay visible in the event log, and a resend of one is caught as a duplicate. A 4xx would be wrong: a 400 says the event is invalid when it is only late, and any other error makes the machine retry it forever.
- **The newest-or-stale check is one conditional update:** `UPDATE machine SET last_seq = seq WHERE id = … AND last_seq < seq`. One changed row means newest. Reading `lastSeq` and comparing in code would let two events processed at the same moment both count as newest. When it changes the row, the row stays locked until the transaction ends, so a machine's events are processed one after another, which the failure and job event effects rely on.
- With the current simulator a stale event is rare: its outbox sends one event at a time, in order. It happens with two processes for one machine, a network that reorders requests (the W4-05 drop/delay flag), or a real controller.
- **Known limit:** `seq` comes from the simulator's real clock at startup. If that clock is set back and the simulator restarts, its events look stale until real time passes the old `lastSeq`. Reseeding resets `lastSeq` to 0.

## Ingest API

The two endpoints machines use. The request and response shapes are in `packages/shared/src/ingest.ts`.

- **Both need the shared `INGEST_TOKEN`**, sent as `Authorization: Bearer <token>`; anything else gets 401. One fake `MACHINE_FAILURE` would release jobs and reroute orders, so these are the only endpoints that are protected. It is one secret for all machines, not a login: enough to keep out anything that isn't ours, not to tell machines apart. The token is compared in constant time.
- The check is attached to each ingest route, not with `router.use`, because the ingest routes share `/api/machines` with the UI's reads, which need no token.

**`POST /api/machines/:id/heartbeat`**, in one transaction:

1. Set `lastHeartbeatAt` to the simulated time (404 if there is no such machine).
2. Return the machine's `PENDING` and `DELIVERED` commands, oldest first, and mark the `PENDING` ones `DELIVERED`.

- `DELIVERED` means the command was handed out at least once, not that the machine got it; only its confirming event makes it `ACKED`. Until then it is sent with every heartbeat, so a lost response loses nothing.
- **A heartbeat changes things in two cases only.** It ends `OFFLINE` (see "Recovery"): `OFFLINE` means "we stopped hearing from it", so hearing from it again is what ends it. And it is compared with the job the backend thinks the machine is running, so a job the machine lost is noticed (see "Job events"). Every other status change comes from events, which are deduplicated and ordered.
- A stored command that doesn't match the shared schema is logged and skipped. A 500 would block every heartbeat from that machine, which would then be marked offline and have its work rerouted because of one bad row.
- Successful heartbeats are not written to the request log (10 machines would add 10 lines a second); failed ones are.
- **The answer carries the clock** (`{ commands, clock }`, the same `clock` as `GET /api/clock`), so a machine follows within a second when the clock starts over after a restart or a demo reset.

**`POST /api/machines/:id/events`**, in one transaction:

1. Move `Machine.lastSeq` up to the event's `seq` if it is the newest event from the machine so far; otherwise the event is stale (404 if there is no such machine, 400 if the body is invalid).
2. Store the event with `receivedAt` set to the simulated time, flagged `stale` if it is. If an event with the same `(machineId, eventId)` is already stored, reply `{ result: 'DUPLICATE' }` and stop. Stored with `ON CONFLICT DO NOTHING` rather than by catching the unique-constraint error, because an error inside a Postgres transaction aborts the whole transaction. A duplicate never moves `lastSeq` in step 1, because its original already moved it to at least the same `seq`.
3. Acknowledge the command the event confirms (table below), stale or not.
4. A stale event stops here with `{ result: 'STALE' }`. Otherwise the event's effects are applied (see "Job events" and "Failure detection") and the reply is `{ result: 'STORED' }`.

Every reply is 200, so the machine moves on to its next event.

| Event             | Acknowledges                           |
| ----------------- | -------------------------------------- |
| `JOB_STARTED`     | the `START_JOB` with the same `jobId`  |
| `JOB_CANCELLED`   | the `CANCEL_JOB` with the same `jobId` |
| `MACHINE_FAILURE` | every open `FAIL` for the machine      |
| `MACHINE_RESET`   | every open `RESET` for the machine     |
| `JOB_COMPLETED`   | nothing                                |

- Events are stored whatever the machine's status, including `OFFLINE`.
- A new `MACHINE_FAILURE` marks the machine `ERROR` (see "Failure detection"). Job events move jobs, orders and the machine on (see "Job events").

## Simulator

`apps/simulator` pretends to be one machine's controller; start one process per machine. `npm run sim:all` (`src/launcher.ts`) does that for every machine `GET /api/machines` lists, waiting for the API first, so the launcher always matches the database. Each machine keeps its own process, as a real controller would, so one crashing doesn't stop the rest; Ctrl+C reaches them all from the terminal, and each gets 5 seconds to send its queued events before the launcher kills it. Each also gets an IPC channel to the launcher that carries no messages: it closes when the launcher dies however it dies, and the simulator then stops too, so a killed launcher never leaves ten machines heartbeating with nobody to stop them. (On Windows, Node already ends a parent's children with it, abruptly.) The backend can't tell it from a real machine, because it only sees the messages (`packages/shared/src/ingest.ts`).

| Input                        | From       | To      | Event sent                                       |
| ---------------------------- | ---------- | ------- | ------------------------------------------------ |
| `START_JOB`                  | `IDLE`     | RUNNING | `JOB_STARTED`                                    |
| job's duration has passed    | `RUNNING`  | IDLE    | `JOB_COMPLETED`                                  |
| `FAIL`                       | any        | ERROR   | `MACHINE_FAILURE` (with job)                     |
| `CANCEL_JOB` for its own job | `RUNNING`  | IDLE    | `JOB_CANCELLED`                                  |
| `CANCEL_JOB` for another job | any        | same    | `JOB_CANCELLED`                                  |
| `RESET`                      | any        | IDLE    | `JOB_CANCELLED` if running, then `MACHINE_RESET` |
| `START_JOB`                  | not `IDLE` | same    | none; waits, and is resent                       |

- The state machine is a pure function (`src/domain/machine.ts`); the I/O lives around it.
- Every real second: check whether the running job has finished, send queued events, send a heartbeat (`state` and `jobId`), carry out the returned commands. Their events wait for the next tick, so a command is confirmed about a second after it was delivered. Events go before the heartbeat, so the backend usually hears `JOB_COMPLETED` before a heartbeat saying `IDLE`. Only usually: when an event can't be delivered, the outbox waits to retry it and the heartbeat is sent anyway, so the backend can hear "`IDLE`" while the `JOB_COMPLETED` is still on its way. The backend's grace period for a job missing from heartbeats (see "Job events") covers that.
- **Events get 1 real second per tick, all before the heartbeat.** A new send starts only within that second; the rest wait for the next tick. Without the limit, a long queue (after an outage) or a slow backend would hold the heartbeat back until every event was sent, and a machine that is working fine could miss the 10-second heartbeat timeout and go `OFFLINE`. With it, the heartbeat waits for at most that second plus one slow send, which the 5-second request timeout cuts off, so heartbeats are at most about 7 seconds apart. Events are not also sent after the heartbeat: then a slow send after one heartbeat and another before the next could hold it back almost 10 seconds.
- **Jobs run on simulated time.** A job lasts `plannedEnd − plannedStart` of simulated time from when its command arrives, and finishes once the backend's simulated time passes that point. The simulator reads that time from `GET /api/clock` at startup, then from every heartbeat's answer, and estimates it in between from the scale, like the UI. Reading it every second means a clock that starts over (a restart, a demo reset) is followed at once; read less often, a job started just after would be timed against the old clock and run hours too long.
- **A running job keeps its remaining time when the clock jumps.** A reading more than 10 real seconds' worth of simulated time away from the estimate means the backend's clock jumped (a smaller gap is just request delay), and the running job's end moves by the same amount. Otherwise a job running when the backend restarts would stay `RUNNING` for as many hours as the clock went back. After a demo reset the job is gone anyway: the `RESET` command stops it.
- **Retries and seq use real time.** Simulated time is for the factory (jobs, deadlines, heartbeat timeouts); real time is for the computers (retry delays, request timeouts, how often loops run). A backend that is down doesn't recover 60× faster, so a backoff in simulated time would hammer it. `seq` starts at the real time because it must never go backwards, and the simulated clock does go back when the backend restarts.
- **At-least-once delivery:** events wait in an in-memory outbox and are sent one at a time, in order. Each stays at the front until the backend answers 2xx, retrying with backoff (0.5 s, doubling to 5 s, in real time), so a lost response means a real duplicate. Only a 400 drops an event, because sending it again cannot help.
- A heartbeat that fails is not retried; the next one follows a second later. The machine keeps running while the backend is down. A failure is logged once, not every second, and logged again only when its kind changes. A 401 is logged as an error that names `INGEST_TOKEN`: unlike an outage it won't fix itself, since the simulator's token differs from the backend's until someone changes one.
- The outbox is in memory, so undelivered events are lost if the process stops. A real controller would persist them; here the backend's missed-heartbeat timeout covers a machine that disappears. On Ctrl+C or a container stop it makes one last try at once, even while waiting to retry, since there will be no later one.

## Failure detection

The backend learns that a machine has failed in one of two ways, and both call the same function, `handleMachineFailure` (`operations/machine-failure.ts`):

| How                                                                  | Machine becomes | From                         |
| -------------------------------------------------------------------- | --------------- | ---------------------------- |
| It says so: a new (not stale, not duplicate) `MACHINE_FAILURE` event | `ERROR`         | `IDLE`, `RUNNING`, `OFFLINE` |
| It goes silent: no heartbeat for `HEARTBEAT_TIMEOUT_SECONDS` (10 s)  | `OFFLINE`       | `IDLE`, `RUNNING`            |

- Routing already skips `ERROR` and `OFFLINE` machines, so a failed machine gets no new work. Its existing jobs are freed in the same transaction as the status change, and their orders are rerouted afterwards, one transaction per order (see "Failure handling").
- **`OFFLINE` → `ERROR`:** a machine we couldn't hear that comes back saying it is broken is broken.
- **`ERROR` doesn't become `OFFLINE`** when it goes quiet: it is already unavailable, and recovery stays simple (`ERROR` ends with `MACHINE_RESET`, `OFFLINE` ends when heartbeats return).
- **A new machine starts `OFFLINE`** (the database default) and its first heartbeat brings it to `IDLE`. A machine we have never heard from is not available, so after seeding, routing finds machines only once their simulators run.
- **The timeout is 10 real seconds**, above the simulator's 5-second request timeout, so a slow backend doesn't mark healthy machines offline. It is converted to simulated time with the scale (10 simulated minutes at 60×), because `lastHeartbeatAt` is simulated time.
- **The check runs in the background every 2 real seconds** (`background/heartbeat-monitor.ts`, started in `index.ts`). The first check waits one full timeout after the backend starts: after a restart every machine's last heartbeat looks old, and the simulators need a moment to get through again.
- **Silent means the last heartbeat is more than one timeout away from now, in either direction.** Before now is the usual case. After now happens after a backend restart: the clock starts again at the real time, usually far behind where it was (about 59 simulated minutes per real minute the backend ran), so a heartbeat recorded before the restart looks like it is in the future. Without this, a machine that died before the restart would look alive until the clock caught up, and routing and the dispatcher would keep giving it work.
- **A heartbeat arriving at the same moment wins.** The status change re-checks "still silent?" in the same `UPDATE`, so a machine whose heartbeat just landed is left alone. That heartbeat can be slightly later than the check's "now", which is why "in the future" also needs more than one timeout.
- Each silent machine is handled in its own transaction, so one machine's failure handling can't hold up or undo another's.
- Background loops (`background/loop.ts`) never overlap: the next run is scheduled only after the previous one finishes, and a failed run is logged and retried on the next tick.

## Failure handling

A failure is handled in two parts:

- **One short transaction frees the work** (`handleMachineFailure` in `operations/machine-failure.ts`, steps 1 to 5 below). For a failure event, it also stores the event, so a duplicate stops before any of this.
- **Then each affected order is rerouted in its own transaction**, by the blocked-order retry (`operations/blocked-orders.ts`), in the background a moment later (step 6).

**Why not one transaction for everything:** rerouting all of a machine's orders in one go keeps every one of them locked the whole time, and one booking clash with another request rolls back and redoes all of them. A machine with 50 orders would mean a transaction of seconds, likely to clash and to hit the timeout. Small transactions lock one order at a time, and a clash only redoes that order. The price is a moment where an order has lost its job but has no new proposal yet. It is `BLOCKED` in that moment, which is safe: if the backend stops halfway, the orders not yet rerouted are still `BLOCKED`, and the next retry (asked for at startup too) picks them up.

1. **Status:** the machine becomes `ERROR` or `OFFLINE` (see "Failure detection"). If it was already failed, stop: this is what makes running it twice safe.
2. **Lock the affected orders** (those with jobs on the machine), always in id order, so an approval or rejection at the same moment waits instead of clashing, and two failures can't deadlock. Then read the jobs again, in case one of those just changed them.
3. **Free each active job:**

| The job belonged to                                        | Job becomes | Its decision becomes |
| ---------------------------------------------------------- | ----------- | -------------------- |
| an approved decision (order `APPROVED` or `IN_PRODUCTION`) | `RELEASED`  | stays `APPROVED`     |
| a proposal (order `ROUTED` or `REROUTE_PENDING`)           | `CANCELLED` | `SUPERSEDED`         |

4. **Cancel the machine's open `START_JOB` commands.** Only those: a queued `RESET` is how a broken machine comes back, and a queued `CANCEL_JOB` must still reach it. This comes after step 3, which needs to see which `START_JOB`s were already handed out.
5. **Each affected order becomes `BLOCKED`**, with the failure as its reason ("Machine HAM-1 failed (ERROR)."), and a retry is asked for once the transaction is saved.
6. **The retry reroutes each order, most urgent deadline first**, so it gets the first free slot, one transaction per order. Routing skips the failed machine on its own. The new decision is `kind: REROUTE` with `supersedesId` pointing at the decision it replaces, and its explanation starts with the failure. A machine is found: the job is booked and the order becomes `REROUTE_PENDING`, waiting for approval (rule 8). None fits: the decision is `NO_ELIGIBLE_MACHINE` and the order stays `BLOCKED` with that explanation as its reason. The released job is kept either way, so nothing is lost.

- **How the retry knows an order is a reroute** (`planNextRouting` in `operations/propose-route.ts`): the order is `BLOCKED`, and its open decision (one that no other decision replaces yet) is `APPROVED` or `SUPERSEDED`, meaning its job was freed by a failure. "Open" rather than "newest by `createdAt`": two decisions can be made in the same simulated millisecond, and then "newest" is a coin toss. "Try routing again" by hand uses the same rule, so it makes the same reroute.
- **A reroute that crashes** (an unexpected error, not a clash) rolls back; the order stays `BLOCKED` and the retry asks for another run, so it isn't left waiting for some unrelated event. It asks at most 3 times in a row for the same order: one that crashes every time would otherwise be retried every second forever. After that it waits for the next failure, recovery or restart, each of which tries it once more.
- **An `OFFLINE` machine may still be running** (it only lost its network). For each released job it may have started (the job was `RUNNING`, or its `START_JOB` was handed out), a `CANCEL_JOB` is queued straight away and goes out with the machine's first heartbeat when it reconnects. The simulator confirms a `CANCEL_JOB` even for a job it isn't running, so sending one is always safe. A machine in `ERROR` has already dropped its job.
- **Known limitation: an `OFFLINE` machine can make the same order twice.** It doesn't know its job was moved, so it keeps working on it until its `CANCEL_JOB` arrives, which only happens when it reconnects. If the reroute is approved and starts in the meantime, both machines are making the order. Accepted for v1: the backend's data stays correct, because the old job is `RELEASED` and its late completion changes nothing (see "Job events"; and "Still open" for the fix).
- **If a reroute booking clashes** with another request booking at the same moment, that order's transaction rolls back and runs again, up to 5 attempts, like routing (`inBookingTransaction` in `config/database.ts`). Only that one order is redone.
- **Routing never books on a machine that just failed.** Routing reads the machines without a lock, so the chosen one may have failed since. Just before booking, it locks the chosen machine's row and reads its status again; if it is now `ERROR` or `OFFLINE`, nothing is saved and routing runs again. The lock also makes a failure in progress on that machine finish first, so a job can't land on it after the failure has collected its jobs.
- A transaction may run for up to 10 seconds (`config/database.ts`); with one order per reroute transaction, that limit doesn't grow with the number of orders.
- A machine that failed midway restarts the full quantity elsewhere. Partial progress is not modeled in v1.

## Recovery

A failed machine comes back in one of two ways (`operations/machine-recovery.ts`):

| What arrives                 | Machine was          | Becomes                                    |
| ---------------------------- | -------------------- | ------------------------------------------ |
| A new `MACHINE_RESET` event  | `ERROR` or `OFFLINE` | `IDLE`, or `OFFLINE` if its site is `DOWN` |
| A heartbeat saying `IDLE`    | `OFFLINE`            | `IDLE`, if its site is `UP`                |
| A heartbeat saying `ERROR`   | `OFFLINE`            | `ERROR` (its work moved when it went off)  |
| A heartbeat saying `RUNNING` | `OFFLINE`            | stays `OFFLINE`                            |

- **`RUNNING` keeps it `OFFLINE`:** it is still running a job that was moved elsewhere. Its queued `CANCEL_JOB` stops it, and the next heartbeat says `IDLE`.
- **A reset on a `DOWN` site makes the machine `OFFLINE`, not `IDLE`:** it works, but can't take work until the site is back. Its first heartbeat after that brings it back.
- **Blocked orders are retried after every recovery that makes a machine `IDLE`** (`operations/blocked-orders.ts`), most urgent deadline first, the same retry that reroutes a failed machine's orders (see "Failure handling"). An order that fits now gets a proposal: `ROUTED`, or `REROUTE_PENDING` if it was waiting for a reroute. One that still fits nowhere stays `BLOCKED`, and a "no eligible machine" decision is saved only if its open decision isn't one already, so recoveries don't fill its history with identical decisions. "Try routing again" by hand always saves one.
- **The retry runs in the background**, not inside the request that brought the machine back. A recovery usually happens inside a heartbeat, which must stay fast: a slow heartbeat looks like a dead machine. The recovery only asks for a retry (an in-memory flag), and a background loop checks every real second and does the routing. The backend also asks for one when it starts, so a request lost in a restart is made up for straight away.
- Each blocked order is retried in its own transaction, so one order's trouble can't undo another's.

## Site down

`POST /api/sites/:id/status` with `{ "status": "DOWN" }` or `{ "status": "UP" }`. Setting the status a site already has changes nothing.

- **`DOWN`:** every working machine at the site becomes `OFFLINE` and its work is freed in one transaction, exactly as for a silent machine; its orders are then rerouted one by one (see "Failure handling"). Reroutes explain it: "Machine HAM-1 failed (OFFLINE): site HAM is down." A machine in `ERROR` stays `ERROR`: it still needs a reset.
- **No `FAIL` is sent** to the site's running machines. A machine that may have started a job already gets a `CANCEL_JOB` queued (the `OFFLINE` rule), which stops it if it can still be reached, without putting it into `ERROR`.
- **`UP`:** the site is available again. Its machines come back on their next heartbeat (see "Recovery"), and each one coming back asks for blocked orders to be retried.
- `Site.status` stays the gate for routing, so a machine's heartbeat cannot make it available while its site is down.

## Operator actions

The network map's site panel lets an operator break and repair machines, for demos and drills. Like taking a site down, these come from the UI and are not protected by the ingest token: v1 has no login.

| Endpoint                       | Queues  | Allowed when the machine is | Machine confirms with |
| ------------------------------ | ------- | --------------------------- | --------------------- |
| `POST /api/machines/:id/fail`  | `FAIL`  | `IDLE` or `RUNNING`         | `MACHINE_FAILURE`     |
| `POST /api/machines/:id/reset` | `RESET` | `ERROR`                     | `MACHINE_RESET`       |

- **They only queue a command; they don't change the machine.** The answer is `202 Accepted` with the command. The machine gets it with its next heartbeat, and its status changes when its event arrives, through the same code as a real breakdown or repair (see "Failure detection" and "Recovery"). So the demo exercises the real path, duplicates and all, rather than a shortcut.
- **Any other status gets 409.** An `OFFLINE` machine would never receive a `FAIL`, and an `ERROR` one has already failed. An `OFFLINE` machine needs no `RESET`: it comes back with its heartbeats.
- **Asking again while the command is still open returns that command** instead of queuing a second one, so a double-click is harmless. The machine's row is locked first (`FOR NO KEY UPDATE`), so two clicks at the same moment can't both see no open command.
- **A `FAIL` stays queued if the machine goes `OFFLINE` before collecting it**, and the machine fails as soon as it reconnects, which may be much later. This is deliberate: the operator asked for that machine to fail, and it does once it can hear the request. Failure handling cancels only `START_JOB`s (see "Failure handling"), so the `FAIL` isn't touched. While the machine is `OFFLINE`, asking again gets 409.

The panel reads two more endpoints, polled every 2 seconds while it is open:

- `GET /api/sites/:id/queue`: each machine with its active jobs (`PLANNED` or `RUNNING`), `RUNNING` first, then by planned start, with each job's decision and order. A `PLANNED` job may belong to a proposal nobody has approved yet, so its decision status is included. The schedule timeline uses the same job shape, from its own endpoint (see "Schedule timeline").
- `GET /api/sites/:id/events?limit=30`: the site's latest machine events, newest first. Stale events are listed and marked. Duplicates are not stored, so they never appear.

## Demo reset

`POST /api/demo/reset` puts the demo back where it starts, in the API's own process: the seed's data, a clock started over at the real time, and every machine told to reset. It answers with the new clock. `npm run demo:reset` calls it (`apps/backend/scripts/demo-reset.ts`; `--api http://localhost:8080` for the Docker demo). `npm run db:seed` is for when the API is stopped (see "Time").

1. **The background loops pause** (`background/tasks.ts`), so none of them reads or changes data halfway through: the dispatcher can't send a job that is about to be deleted, say. They start again afterwards, and the heartbeat monitor waits one full timeout before its first check, as after a restart.
2. **A new clock starts at the real time.** Its time is used for the seed, but it only becomes the app's clock once the seed is saved, so a failed reset leaves both the data and the clock as they were.
3. **In one transaction**, every table is replaced with the seed (`models/seed.model.ts`, the same code `npm run db:seed` and the API container's start run), which gives every machine a `RESET` command.

- **Why the seed gives every machine a `RESET`.** The simulators don't know the data changed. One still running a deleted job would report it in every heartbeat, and a machine reporting a running job stays `OFFLINE` (see "Recovery") until a `CANCEL_JOB` stops it, which the reseed deleted too. A `RESET` stops whatever the simulator is doing: it sends `JOB_CANCELLED` (for a job the backend no longer knows, so ignored) and `MACHINE_RESET`, which brings the machine, `OFFLINE` after the seed, back as `IDLE`. A machine left in `ERROR` by an earlier failure comes back the same way. A machine with no simulator running keeps its `RESET` until one starts, which is harmless. Because the seed itself queues them, every way of seeding starts the machines clean: this reset, `npm run db:seed`, and the API container's start, including when Docker restarts it after a crash.
- **The simulators follow the new clock** from the next heartbeat's answer (see "Ingest API"). Their event `seq` comes from their own real clock and keeps rising, and the seed starts every machine's `lastSeq` at 0, so their events still count as new.
- **Heartbeats and events that arrive during the reset** wait for its transaction, then find their machine replaced; at worst one gets a 404 and is sent again.
- **One at a time:** a reset asked for while one runs gets 409.
- **Who may reset.** Like the operator actions, it has no login in v1. It replaces everything, so it is turned off in production unless `DEMO_RESET_ENABLED=true`; then it answers 404. The Docker demo turns it on. In Docker, `docker compose restart api` resets too (see "Containers").

## Schedule timeline

`GET /api/schedule?from=…&to=…` (in `services/schedule.service.ts`) returns every site and machine, each machine with its jobs that overlap the window, by planned start. Each job has the same shape as in a site's queue: status, planned times, its decision's id, kind and status, and its order.

- **Its own endpoint, not the site queue.** The queue holds only active jobs, one site at a time. The timeline needs every machine at once, and history: after a failure, the demo shows the freed job on the failed machine next to its replacement elsewhere.
- **Which jobs:** every job that overlaps `[from, to)`, including one that runs across either edge, which the screen cuts off. `COMPLETE` and `RELEASED` jobs stay, as history. `CANCELLED` ones are left out: they never ran, and every rejected or expired proposal would clutter the timeline. A job that only touches an edge (ends exactly at `from`) is left out, as there is nothing to draw.
- **A `RUNNING` job is always included**, whatever its planned times. Jobs often run later than planned: the dispatcher starts one only when its machine is free, and it then lasts its full length (see "Dispatcher" and "Simulator"). So a job can still be running after its planned end, and a window starting after that end would leave its machine's row empty while the machine works. The screen draws a running bar until at least now.
- **Every machine gets a row**, even with nothing in the window, so an idle machine is visibly idle.
- **The window is required and at most 14 days**, so one request can't read the whole history; otherwise 400. The UI picks it from the simulated clock.
- **Planned times only.** Jobs store when they were planned to run, not when they really started, finished or were freed, so a released job's bar shows its planned slot, not the moment its machine failed. The real times are in the machine events; using them is left out of v1.
- **At scale**, the range filter uses only the `machineId` index. That is fine for ten machines; at 100 sites it would need a GiST index on `(machine_id, time range)` like `job_no_overlap`'s. That one can't be reused: it covers only active jobs, and the timeline also reads finished and released ones.

**The screen** (`/schedule`, `pages/SchedulePage.tsx`) draws the timeline with plain CSS, no chart library: one row per machine, grouped by site, and each bar positioned by percentages of the window (`lib/schedule.ts` does the arithmetic, the components only draw).

- **The window lives in the URL**: `?range=12h|1d|3d` (default `1d`) and an optional `start`. Without `start` it follows the clock: it begins a twelfth of the range before now (2 h of a day), so what just finished stays visible, rounded down to a whole simulated hour. Rounding keeps the query the same for a simulated hour, about a real minute at 60×, instead of changing on every tick. Earlier and Later move the window by half its range and fix it there; Now goes back to following.
- **Polled every 2 seconds**, like every screen. While a new window loads, the previous one stays on screen, dimmed (`placeholderData`), and its bars are placed by the window it was read for, so nothing jumps.
- **Bars**: running (solid blue), planned and approved (light blue), awaiting approval (dashed), complete (green), released (red stripes, struck through). A running job's bar reaches to at least now, so an overrun shows. A bar cut by the window's edge loses its rounded corner on that side. Each bar links to its order, or, for a reroute awaiting approval, to its card on the reroute screen.
- **Lanes**: active jobs never overlap, so they share a machine's top lane. History can overlap what was booked after it (a released slot is free to book again), and a running job can overrun into the next one; such bars move down a lane and the row grows, so no bar hides another.
- Times are shown in the browser's time zone, like everywhere else; the hour ticks fall on whole local hours.

## Time

The demo runs on a simulated clock that is faster than real time, set by `CLOCK_SCALE` (default 60, so a 30-minute job takes 30 real seconds). It starts at the real time when the process starts.

- **There is exactly one clock: the backend's** (`apps/backend/src/domain/clock.ts`, created in `config/clock.ts`). Other processes read it from `GET /api/clock` instead of running their own, because two scaled clocks started at different real times drift apart. The UI ticks between polls by estimating from the last reading and the scale (`hooks/useSimulatedTime.ts`); the simulator reads it the same way (see "Simulator").

- **The rule: anything stored or compared uses simulated time.** That covers deadlines, planned job times, `createdAt`, `receivedAt` and `lastHeartbeatAt`, plus every comparison: deadlines, dispatching, expiry and heartbeat timeouts.
- **Real time is used only for** how often background loops run, and for log timestamps.
- Database columns have no `now()` defaults, so the app always passes `clock.now()`. A forgotten time is a type error, not a silently wrong value.
- The heartbeat timeout is set in real seconds (`HEARTBEAT_TIMEOUT_SECONDS`, default 10) and converted to simulated time with the scale, so the comparison uses two simulated times.
- "Deadline must be in the future" is checked in the backend with the clock, not in the shared schema, which only checks the date's format.
- **A restart moves the clock back** to the current real time, so jobs planned far ahead can end up far in the future. Reset with `POST /api/demo/reset` after restarting (see "Demo reset"). Saving the clock's start in the database would avoid this, but is left out of v1 to keep it simple.
- **Don't seed from another process while the API runs.** `npm run db:seed` counts deadlines from its own clock, which starts at the real time; an API that has run for an hour is 60 simulated hours ahead, so the seed's orders would be close to or past their deadlines. The demo reset reseeds inside the API instead.
- Tests replace the clock with a manual one that only moves when the test moves it.

## Containers

`npm run stack:up` (`docker compose up --build -d --wait`) builds two images from the root `Dockerfile` and starts the whole demo: PostgreSQL, the API, the UI on `http://localhost:8080`, and one simulator per seeded machine.

- **Two images.** `app` holds the built API and simulators; `web` is nginx with the UI's built files. Both come from one `build` stage that runs `npm ci` once for every workspace and builds shared, backend, simulator and frontend, so the workspaces are wired up exactly as in development.
- **`app` keeps every dependency** (about 1.5 GB). Migrating and seeding on start need the `prisma` CLI and `tsx`, which are dev dependencies, and the seed is TypeScript run straight from `prisma/`. A slim production image would compile the seed, run migrations from a separate one-off image, and copy only `npm ci --omit=dev` output and `dist/` into the final stage. Left out of v1: the image is for running the demo on one machine, not for shipping.
- **nginx in front of the API.** It serves the UI and forwards `/api` to the API container, as the Vite dev server does in development, so the browser sees one origin, the UI keeps calling relative `/api/...` URLs, and the API needs no CORS. Any other path gets `index.html`, so links such as `/schedule` work when opened directly. Built assets are cached for a year (their names change with their content); `index.html` is never cached, so a new build shows at once. The API's port is not published to the host, which leaves port 4000 free for `npm run dev`.
- **The API migrates and reseeds on every start**: `prisma migrate deploy`, then `prisma/seed.ts --allow-production`, then the server. The simulated clock starts over with the API (see "Time"), so data kept from an earlier run would sit hours ahead of it: planned jobs wouldn't start until the clock caught up, and proposals wouldn't expire. Starting from the seed each time keeps the data and the clock together, and makes `docker compose restart api` a way to reset the demo without Node on the host (`POST http://localhost:8080/api/demo/reset` is the other, see "Demo reset"). The seed gives every machine a `RESET` (see "Demo reset"), so simulators still running deleted jobs stop them and come back `IDLE` within seconds, also when Docker restarts a crashed API. The simulators also restart with the API on `docker compose restart api` (`depends_on` with `restart: true`), which starts each one with an empty outbox. The cost is that any restart of the API starts the demo over. Keeping the data would need the clock's start saved in the database, which v1 leaves out. `--allow-production` is needed because the image sets `NODE_ENV=production`, where a plain `npm run db:seed` still refuses.
- **One container per machine**, ten services sharing one YAML anchor. A container is a machine: `docker compose stop sim-lon-mill5-1` takes LON-MILL5-1 OFFLINE after the heartbeat timeout, and `start` brings it back, which is how the demo shows a failure. They run from the `app` image, wait for the API's health check, and are stopped with `SIGTERM` (through `init`), which the simulator already handles. Adding a machine to the seed means adding a service here.
- **The database is shared with development.** The stack's `postgres` service is the one `npm run db:up` starts, on the same volume and port, so starting the stack replaces the development data with the seed. Don't run `npm run dev` while the stack is up: two APIs on one database would both dispatch commands and expire proposals. Reset the stack with `docker compose restart api`, not `npm run db:seed` from the host: the host's seed counts deadlines from real time, which is behind the clock of an API that has been running for a while. `docker compose down -v` deletes the volume.
- `INGEST_TOKEN` defaults to a demo value in `docker-compose.yml`; set it in the shell or a `.env` file next to the compose file to change it for the API and every simulator at once.
- **Postgres is healthy only once it answers over TCP** (`pg_isready -h 127.0.0.1`). While the image creates a new database, it runs a temporary server that answers only on the local socket, so the plain check could pass before the API can connect.
- CI's `docker` job builds the images, starts the stack and checks that the UI loads and `/api/sites` answers through nginx.

## Still open

- **A self-stopping lease for machines that lose contact.** This fixes the double work described under "Failure handling". A machine would stop its own job after about 8 real seconds without a successful heartbeat, which is shorter than the backend's 10-second `OFFLINE` timeout, and queue a `JOB_CANCELLED` event. By the time the backend calls the machine `OFFLINE` and moves its work, it has already stopped. This is how real machines guard against a lost network, but v1 leaves it out: the simulator's network outages are short, and the backend's data stays correct without it. Not built.
