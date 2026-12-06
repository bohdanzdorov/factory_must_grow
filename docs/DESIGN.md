# Design

Factory Must Grow routes manufacturing orders across a small network of factories and keeps the plan correct when machines fail. This page is the place to start: what the system does, the rules it must never break, how it behaves when things go wrong, what it trades away, and what would change at 100 sites.

Every point here is worked out in detail, with the reasons and edge cases, in [design-decisions.md](design-decisions.md). The test that proves each situation is listed in [test-scenarios.md](test-scenarios.md), and the demo's data in [seed-data.md](seed-data.md).

## 1. What it is

Three factories (Hamburg, London, Kyiv) with ten machines between them. Each order needs some capabilities (5-axis milling, turning, inspection…), a quantity and a deadline, and must be shipped to a destination country. The system picks the machine that delivers it on time with the most room to spare, asks an operator to approve, starts the job, and when a machine fails, moves its work elsewhere, again with the operator's approval.

| Part        | What it does                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL  | Holds everything: sites, machines, orders, routing decisions, jobs (the bookings), commands and machine events                           |
| Backend API | Express. Routes orders, records approvals, receives heartbeats and events, and runs three background loops                               |
| Operator UI | React. Network map, orders, reroute review, schedule timeline. Asks the API for fresh data every 2 seconds                               |
| Simulators  | One process per machine, pretending to be its controller. The backend can't tell them from real machines, as it only sees their messages |

**The messages between them:**

- **Heartbeat**, machine → backend, every real second: "I am `IDLE` / `RUNNING` job X / in `ERROR`". The answer carries the commands waiting for that machine (`START_JOB`, `CANCEL_JOB`, `FAIL`, `RESET`) and the current simulated time.
- **Event**, machine → backend, when something happens: `JOB_STARTED`, `JOB_COMPLETED`, `JOB_CANCELLED`, `MACHINE_FAILURE`, `MACHINE_RESET`. Each has a unique `eventId` and a rising sequence number `seq`. Each command is confirmed by one of these events, not by a heartbeat.
- **UI requests**, browser → backend: reads every 2 seconds, plus operator actions (route, approve, reject, fail or reset a machine, take a site down).

**Background loops** in the backend: the **dispatcher** (every second: expires proposals nobody approved in time, and queues `START_JOB` for approved jobs whose time has come), the **heartbeat monitor** (every 2 seconds: marks silent machines `OFFLINE`), and the **blocked-order retry** (every second, when asked: routes `BLOCKED` orders again).

**Time is simulated**, 60 times faster than real time by default, so a 30-minute job takes 30 real seconds. The backend owns the only clock; the UI and the simulators read it from the API.

## 2. Business rules

The eight rules the system is built around, what enforces each one, and where it is tested (files in `apps/backend/test/`).

| #   | Rule                                                                                                                                   | Enforced by                                                                                                                                                                                                                                                                        | Proved by                                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1   | A machine runs one job at a time. Bookings on one machine never overlap, enforced by the database                                      | The `job_no_overlap` exclusion constraint on the `job` table: no two `PLANNED` or `RUNNING` jobs on a machine may share any time. A booking that clashes is rolled back: routing tries again, "Approve instead" answers 409. The dispatcher only starts a job on an `IDLE` machine | `job-overlap.test.ts`, `concurrency.test.ts`, `routing-endpoint.test.ts`              |
| 2   | A machine must support every capability the order needs                                                                                | Routing (`domain/routing.ts`) rejects a machine that lacks any of them, with the reason stored                                                                                                                                                                                     | `routing.test.ts`                                                                     |
| 3   | Machines in `ERROR` or `OFFLINE`, and sites that are down, get no new work                                                             | Routing rejects them, and locks and rechecks the chosen machine just before booking. Approving rechecks the machine and its site. The dispatcher only starts jobs on an `IDLE` machine at an `UP` site                                                                             | `routing.test.ts`, `failure-races.test.ts`, `decisions.test.ts`, `dispatcher.test.ts` |
| 4   | Every routing decision stores the chosen option, the rejected candidates and the reasons                                               | Each routing run saves a `RoutingDecision` with one `RoutingCandidate` row per machine (its timing, rank or rejection reason) and a written explanation. A run that finds nothing is saved too, as `NO_ELIGIBLE_MACHINE`                                                           | `routing-endpoint.test.ts`, `routing.test.ts`                                         |
| 5   | A failure never deletes a job. Its jobs are released and rerouted, or the order is `BLOCKED` with a visible reason                     | Failure handling marks approved jobs `RELEASED` and unapproved ones `CANCELLED`, never deletes them, and sets each order `BLOCKED` with the failure as its reason. The retry then proposes a reroute, or stores why none fits                                                      | `reroute.test.ts`, `failure-scenarios.test.ts`                                        |
| 6   | Processing the same machine event twice has the same effect as once                                                                    | Events are unique by `(machineId, eventId)`; a resend saves nothing (`ON CONFLICT DO NOTHING`) and is answered `DUPLICATE` without doing anything. Failure handling also stops if the machine has already failed                                                                   | `ingest.test.ts`, `reroute.test.ts`, `machine-failure.test.ts`                        |
| 7   | A stale event (a `seq` no higher than one already processed for that machine) never overwrites newer state                             | One conditional update, `SET last_seq = seq WHERE last_seq < seq`, decides "newest or stale". A stale event is stored, flagged, and confirms its command, but changes no state                                                                                                     | `ingest.test.ts`, `machine-failure.test.ts`, `recovery.test.ts`                       |
| 8   | Every routing proposal needs human approval, reroutes included. Until then the order is `REROUTE_PENDING` and the released job is kept | Every routing run produces a `PROPOSED` decision; only an operator makes it `APPROVED`, and the dispatcher only starts jobs whose decision is `APPROVED`. A reroute links (`supersedesId`) to the decision whose job was released, and that job stays `RELEASED` as history        | `dispatcher.test.ts`, `reroute.test.ts`, `reroutes.test.ts`                           |

On top of checking responses, many tests check the whole database afterwards (`test/helpers/consistency.ts`): no overlapping jobs, no active job on a failed machine, at most one running job per machine, every order's status matching its jobs and decisions. With the constraint removed, every stress test in `concurrency.test.ts` fails with overlapping jobs.

## 3. How an order moves

```mermaid
%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}}}%%
flowchart LR
    DRAFT -->|a machine fits| ROUTED
    ROUTED -->|approved| APPROVED
    APPROVED -->|JOB_STARTED| IN_PRODUCTION
    IN_PRODUCTION -->|JOB_COMPLETED| COMPLETE
    DRAFT -->|no machine fits| BLOCKED
    IN_PRODUCTION -->|machine fails or job lost| BLOCKED
    BLOCKED -->|reroute proposed| REROUTE_PENDING
    REROUTE_PENDING -->|approved| APPROVED
```

The diagram shows the main path and a failure during production. Step by step:

1. **Routing** looks at every machine. It rules out each one for the first reason that applies, in a fixed order: rejected for this order by an operator, missing a capability, site down, machine in `ERROR` or `OFFLINE`, no shipping route, misses the deadline. For each remaining machine it finds the earliest free gap long enough for the job, but never earlier than now plus the approval window (2 real minutes), so the operator has time to read the proposal. Production time is the quantity times the cycle times of every required step; shipping days are added to get the arrival. The winner has the most slack before the deadline, then the least busy site, then the lowest machine id. Routing is a pure function: the same input always gives the same answer.
2. **The proposal books its slot at once**, as a `PLANNED` job, in the same transaction that saves the decision. The order is `ROUTED`. If no machine fits, the order is `BLOCKED` and the decision explains why for every machine.
3. **The operator approves, rejects with a reason, or picks another candidate** ("Approve instead"). Rejecting or letting the proposal expire frees the slot and returns the order to `DRAFT`.
4. **The dispatcher starts the job** when its planned start comes and the machine is `IDLE`, by queuing a `START_JOB`. The next heartbeat carries it to the machine. The order becomes `IN_PRODUCTION` when the machine's `JOB_STARTED` arrives, and `COMPLETE` with `JOB_COMPLETED`.

The moves the diagram leaves out:

- A proposal that is rejected or expires sends `ROUTED` or `REROUTE_PENDING` back to `DRAFT`.
- A machine failure makes any order with work on that machine `BLOCKED`: `ROUTED`, `APPROVED` and `REROUTE_PENDING` too, not only `IN_PRODUCTION`.
- A `BLOCKED` order becomes `REROUTE_PENDING` when it was blocked by a failure (its work was freed), and `ROUTED` when it was blocked because no machine fitted the first time.

Every allowed status change is listed in `domain/order-status.ts` and checked before saving, so an impossible move (`COMPLETE` back to `DRAFT`, say) is never stored.

## 4. Failure model

What can go wrong, how the backend notices, and what happens.

| What fails                                           | How it is noticed                                                | What happens                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A machine breaks                                     | It sends `MACHINE_FAILURE`                                       | Machine `ERROR`. In one short transaction its jobs are released (approved) or cancelled (proposals), its waiting `START_JOB`s cancelled, and each affected order set `BLOCKED`. Then each order is rerouted in its own transaction, most urgent deadline first, and waits for approval                                                                                      |
| A machine goes silent (crash, network)               | No heartbeat for 10 real seconds                                 | Machine `OFFLINE`, same handling as a breakdown. It may still be working, so a `CANCEL_JOB` is queued for any job it may have started, and goes out the moment it reconnects                                                                                                                                                                                                |
| A whole site goes down                               | An operator sets the site `DOWN`                                 | Every working machine there becomes `OFFLINE`, same handling. No `FAIL` is sent; machines that can still be reached get `CANCEL_JOB`                                                                                                                                                                                                                                        |
| A machine loses its job (simulator restarts mid-job) | Its heartbeats stop reporting the job the backend thinks it runs | After a 30-second grace period (a late `JOB_COMPLETED` may still be on its way), the job is released and the order rerouted, as after a failure                                                                                                                                                                                                                             |
| A job is stopped mid-run (reset)                     | `JOB_CANCELLED` for a running job                                | The job is released and the order rerouted                                                                                                                                                                                                                                                                                                                                  |
| The API restarts (crash, deploy)                     | Simulators' requests fail                                        | Machines keep running their jobs. Events wait in each simulator's outbox and are retried with backoff (0.5 s up to 5 s), in order; heartbeats are simply skipped. The restart starts the simulated clock over, so the old plan sits hours in the future: the Docker demo reseeds on every start, and in development `npm run demo:reset` does the same (see "Known limits") |
| The API runs but can't reach the database            | Requests and background loops fail                               | The same on the machines' side. Nothing is dispatched meanwhile, so due jobs start late, with a warning in the log, once the database is back. An outage longer than the heartbeat timeout may also take machines `OFFLINE` when it ends (see "Known limits")                                                                                                               |
| A response is lost                                   | The sender doesn't get its answer                                | Events are sent again until a 2xx arrives, and duplicates are recognised by `eventId`. Commands are resent with every heartbeat until their confirming event arrives, and the simulator ignores command ids it has already carried out                                                                                                                                      |
| Messages arrive out of order                         | An event's `seq` is not above the machine's `lastSeq`            | The event is stored and flagged stale. It still confirms its command, but changes no state                                                                                                                                                                                                                                                                                  |
| Two people click at the same moment                  | Two requests touch the same order, machine or slot               | Row locks make them take turns; a decision only changes if it still has the status that was read; the exclusion constraint refuses an overlapping booking. Double-clicks return the existing result                                                                                                                                                                         |
| The API crashes halfway through handling a failure   | —                                                                | The failure transaction rolls back as a whole. Orders already freed but not yet rerouted stay `BLOCKED`, which is safe, and the API asks for a retry when it starts                                                                                                                                                                                                         |

A broken machine comes back with `MACHINE_RESET` (the operator's Reset, or a real repair); a silent one comes back when its heartbeats return, but only once it reports no running job, as its old job has moved. Every machine that comes back `IDLE` asks for `BLOCKED` orders to be retried.

### A failure, from start to finish

```mermaid
sequenceDiagram
    participant A as Machine A
    participant API as Backend
    participant Op as Operator
    participant B as Machine B

    A->>API: MACHINE_FAILURE event
    Note over API: One transaction: A becomes ERROR, its job RELEASED,<br/>its open START_JOB cancelled, the order BLOCKED
    API-->>A: 200 STORED
    Note over API: Blocked-order retry, a second later: route again without A,<br/>book a PLANNED job on B, order REROUTE_PENDING
    Op->>API: GET /api/reroutes (every 2 s)
    API-->>Op: Released job, proposal on B, explanation
    Op->>API: Approve
    Note over API: Recheck B and its site, decision APPROVED, order APPROVED
    Note over API: At the planned start the dispatcher queues START_JOB for B
    B->>API: Heartbeat (IDLE)
    API-->>B: Commands (START_JOB) and the clock
    B->>API: JOB_STARTED event
    Note over API: Job RUNNING, order IN_PRODUCTION, START_JOB confirmed
```

### What may degrade, and what must never break

**May degrade:**

- **Timeliness.** A job can start late (the machine was busy, the backend was down, the operator was slow), and a released job restarts in full on its new machine, so a deadline can be missed. The operator sees it.
- **Freshness.** The UI is up to 2 seconds behind; a silent machine is noticed after 10 seconds; a lost job after 30.
- **Availability of routing.** Under a burst of simultaneous route requests, some get 409 and must be retried. An order with no machine left stays `BLOCKED` until something recovers.
- **Effort.** An unreachable machine may keep working on a job that has already moved (see "Known limits").

**Must never break:**

- No two active jobs overlap on a machine (rule 1).
- No work is ever deleted or silently lost: every released job stays as history, and every affected order is either waiting for approval of a reroute or `BLOCKED` with a reason (rules 5 and 8).
- No work starts without an operator's approval (rule 8).
- A duplicate or stale message never changes state twice or backwards (rules 6 and 7).
- An order is counted `COMPLETE` only by the job that currently holds its work, never by a late completion of a job that was moved.

## 5. Trade-offs

**The database guards against double-booking, not application code.** An exclusion constraint can't be bypassed by a bug, a forgotten lock or a second backend instance, and it covers every path that books (routing, reroutes, approving another candidate). The cost is Postgres-specific SQL written by hand, because Prisma can't describe it, and an error that arrives as a generic database error that the code has to recognise. Application checks still exist, so the usual case never reaches the constraint; it is the last line, not the only one.

**Human approval for every proposal, reroutes included.** The operator stays in charge and can see why a machine was chosen. The costs: every job starts at least 2 real minutes (120 simulated minutes) after routing, so a reroute after a failure is slower than an automatic one; a proposal nobody approves expires at its planned start and the order goes back to `DRAFT`; and unapproved proposals hold machine time while they wait, which can push other orders later. "Approve instead" softens one of these: picking the second-best machine doesn't mean rejecting and routing again.

**The backend owns routing, not the machines.** Only the backend sees every machine, every booking and every deadline, so only it can choose well, and the choice must be one atomic database transaction to be safe against double-booking. Machines stay simple: they report what they do and carry out commands. The cost is that a machine cut off from the backend can't be given new work, and can't learn that its work moved until it reconnects.

**Polling every 2 seconds instead of WebSockets.** Simple, works through any proxy, and every screen recovers by itself after a backend restart. The cost is a little lag and repeated requests that mostly return the same data. Fine for a few operators; see section 6 for many.

**HTTP instead of MQTT for machines.** One protocol, one server, easy to test, no broker to run. At-least-once delivery, deduplication and ordering are built by hand (event ids, `seq`, an outbox in the simulator, commands resent until confirmed), which a broker would partly provide. Real shop-floor equipment more often speaks MQTT or OPC UA.

**One Postgres, no message queue.** Commands are rows that heartbeats pick up, so a command and the state change that created it are saved in the same transaction: no "saved but never sent". Fewer moving parts and nothing to keep in sync. The cost is that every heartbeat is a small database transaction, which is the first limit at scale.

**Optimistic booking.** Route requests don't wait for each other; they compute a plan and try to book it, and a clash rolls back and tries again, up to 5 attempts in all. Normal clicking never notices. But routing is deterministic, so requests fired at exactly the same moment all pick the same slot, and only one wins per round: in a deliberate test with 10 to 20 requests at once, 53 of 100 gave up with 409 (the exact number varies with timing). Nothing was ever wrong in the data. If bursts became normal, route requests could take turns behind a Postgres advisory lock (per site or for the whole network), keeping the constraint as the safety net.

**Small transactions after a failure.** Freeing a failed machine's work is one short transaction; rerouting is one transaction per order. A failed machine with 50 orders doesn't lock all 50 for seconds, and a clash only redoes one order. The cost is a moment in which an order has lost its job but has no proposal yet; it is `BLOCKED` then, which is safe and visible.

## 6. What changes at 100 sites

The demo has 3 sites and 10 machines. At 100 sites with about ten machines each, there are about 1,000 machines and many operators.

- **Heartbeats become the main load.** 1,000 machines at one per second is 1,000 database transactions a second just to say "still here". Options, cheapest first: write `lastHeartbeatAt` only every few seconds, or keep it in memory or Redis and write only status changes; send heartbeats less often, with the timeout raised to match; put a **gateway at each site** that collects its machines' heartbeats and forwards a summary; or move machine traffic to **MQTT** through a broker, which also fits how real controllers talk.
- **More than one API instance.** Requests could be spread across instances, since nearly all state is in the database. The background loops are the problem. They wouldn't do anything twice (the dispatcher locks a machine and checks for an open `START_JOB` before queuing one, and an expiry only changes a decision that is still `PROPOSED`), but several things they rely on live in one process's memory: **the clock**, which each process starts on its own, so instances would disagree about "now"; the "please retry blocked orders" flag, set only in the instance that saw the failure or recovery; and the demo reset, which pauses only its own instance's loops. Every instance would also repeat the same work and wait on the same locks. So the loops should run in one place, either a separate worker process or one instance chosen with a Postgres advisory lock that another takes over if it dies, and the clock should come from the database (or, in production, the simulated clock simply goes away and real time is used).
- **Split by site.** Most work is local to a site: its machines, their bookings, their events. Tables can be partitioned by site (and the event log also by time, with old events archived), and the heartbeat monitor and dispatcher can work site by site, so one busy site doesn't slow the others. Routing still looks across the network, but only reads machines and bookings, so it stays fast with an index over `(machine_id, time range)`. Booking bursts can take turns per site instead of network-wide.
- **An outbox for everything that leaves the database.** Commands already work this way: written in the same transaction as the change, and picked up later. Anything new that tells other systems about a change (an ERP, notifications, a second service, a message broker) should follow the same pattern: write the message to an `outbox` table in the same transaction, and a separate process sends it, so a crash can never save the change without the message or the other way round.
- **Machines stop their own work when cut off.** Today an unreachable machine may keep making an order that has been moved, so for a while two machines make it. The fix, already designed: a machine that hasn't had a successful heartbeat for about 8 seconds (less than the backend's 10-second timeout) stops its job by itself. With hundreds of machines, short network losses happen all the time, so this matters far more than in the demo.
- **Logins, roles and per-machine credentials.** Today anyone who can reach the UI can approve, fail machines or take sites down, and all machines share one token. At scale: operator logins, roles (a site's operator approves that site's work), an audit log of who approved what, and a credential per machine so a leaked one can be revoked alone.
- **The UI pushes instead of polling.** Hundreds of operators each polling several screens every 2 seconds is a lot of identical reads. Server-sent events or WebSockets, sending only what changed, scoped to the sites each operator watches.
- **Real controllers keep their outbox on disk**, so events survive a restart of the controller, and partial progress (parts already made before a failure) is reported, so a moved job restarts with only what is left.

## 7. Known limits

Accepted for v1, each with its reason in [design-decisions.md](design-decisions.md):

- **No logins.** The operator actions and the demo reset are open to anyone who can reach the UI. Only the machine endpoints need a token, one shared by all machines. The demo reset is off in production unless turned on.
- **The clock moves back when the backend restarts.** It starts again at the real time, so data planned under the old clock can sit hours ahead. Restarts of the Docker demo reseed for this reason; in development, run `npm run demo:reset` after restarting. Saving the clock's start in the database would fix it.
- **Double work while a machine is unreachable.** Until the self-stopping lease (section 6) exists, a machine that only lost its network keeps working on a job that has moved. The data stays correct: its late completion is ignored, and a `CANCEL_JOB` stops it when it reconnects.
- **A database outage can take machines `OFFLINE`.** While the database is unreachable, heartbeats fail. When it comes back, the heartbeat monitor may run before the next heartbeats land, see machines as silent whose heartbeat hasn't arrived yet, and reroute their work. A backend restart waits one full timeout before its first check, but a database outage doesn't restart the backend. Not reproduced yet; the fix would be to skip the first check after a run that failed.
- **The simulator's outbox is in memory.** Events not yet delivered are lost if the simulator stops; the heartbeat timeout and the lost-job check then cover it.
- **`seq` comes from the simulator's real clock at startup.** If that clock is set back and the simulator restarts, its events look stale until real time catches up.
- **One machine per order, full restarts.** An order isn't split across machines, and a moved job restarts its full quantity.
- **Orders can't be edited**, so one whose deadline can no longer be met stays `BLOCKED`.
- **The timeline shows planned times**, not when jobs really started or stopped.
- **Bursts of simultaneous route requests** get some 409s (section 5).

## 8. Where to read more

| To learn about                                        | Read                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Every decision, with its reasons and edge cases       | [design-decisions.md](design-decisions.md)                                                   |
| Which test proves which situation                     | [test-scenarios.md](test-scenarios.md)                                                       |
| The demo's sites, machines, orders and shipping times | [seed-data.md](seed-data.md)                                                                 |
| Running it                                            | [README](../README.md)                                                                       |
| Routing                                               | `apps/backend/src/domain/routing.ts`, `apps/backend/src/operations/propose-route.ts`         |
| Failure handling and recovery                         | `apps/backend/src/operations/machine-failure.ts`, `blocked-orders.ts`, `machine-recovery.ts` |
| The messages between machines and backend             | `packages/shared/src/ingest.ts`                                                              |
| The machine simulator                                 | `apps/simulator/src/domain/machine.ts`, `apps/simulator/src/simulator.ts`                    |
