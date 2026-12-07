# Test scenarios

Situations the system must handle, and the test that proves each one. The rules behind them are in [design-decisions.md](design-decisions.md). Test files are in `apps/backend/test/` unless they start with `simulator/`. A row marked **not covered** has no test yet; one marked with a task is for a feature that isn't built yet.

Many failure tests also check the whole database with `helpers/consistency.ts`, not just the responses: no overlapping jobs, no active job or open `START_JOB` on a failed machine, at most one `RUNNING` job per machine, an `IN_PRODUCTION` order has a `RUNNING` job and a `COMPLETE` one a `COMPLETE` job, one proposal per waiting order, every reroute linked to its own order, and so on.

## Routing

| Scenario                                  | Expected result                       | Covered by                                        |
| ----------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| Parallel requests for the same slot       | Exactly one gets it, with no overlap  | `concurrency.test.ts`, `routing-endpoint.test.ts` |
| Two parallel route requests for one order | Only one proposal exists              | `routing-endpoint.test.ts`                        |
| Slot freed in the middle of a schedule    | The next order that fits uses the gap | `routing.test.ts`, `decisions.test.ts`            |
| No machine has every required capability  | `BLOCKED`, with a reason per machine  | `routing.test.ts`, `routing-endpoint.test.ts`     |
| Every candidate misses the deadline       | `BLOCKED`, with a reason per machine  | `routing.test.ts`                                 |
| Two machines tie on slack and site load   | The lower machine id wins, every time | `routing.test.ts`                                 |
| A machine fails while routing chooses it  | Routing notices and picks another     | `failure-races.test.ts`                           |

## Approval

| Scenario                                         | Expected result                                               | Covered by                                      |
| ------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------------- |
| Double-click approve                             | The second click changes nothing                              | `decisions.test.ts`                             |
| Reject, then route again                         | The rejected machine is excluded                              | `decisions.test.ts`, `routing-endpoint.test.ts` |
| Reject, with no other machine available          | `BLOCKED`, with a reason                                      | **not covered**                                 |
| Not approved by `plannedStart`                   | `EXPIRED`, job `CANCELLED`, slot free                         | `decisions.test.ts`, `dispatcher.test.ts`       |
| Approve at the moment it expires                 | Exactly one outcome wins                                      | `dispatcher.test.ts`                            |
| `plannedStart` arrives before approval           | The dispatcher does not start the job                         | `dispatcher.test.ts`                            |
| Approve another viable candidate                 | New `APPROVED` decision replaces the proposal; old slot freed | `approve-alternative.test.ts`                   |
| Approve another candidate of a reroute           | Order `APPROVED`; the released job stays `RELEASED`           | `approve-alternative.test.ts`                   |
| Another order took the candidate's slot          | 409, the proposal unchanged and still approvable              | `approve-alternative.test.ts`                   |
| Candidate's machine or site unavailable          | 409, nothing changed                                          | `approve-alternative.test.ts`                   |
| Candidate is the proposed or a ruled-out machine | 400, nothing changed                                          | `approve-alternative.test.ts`                   |
| Same alternative approved twice                  | One decision, one job                                         | `approve-alternative.test.ts`                   |
| Chosen machine fails later                       | The reroute links to the chosen decision                      | `approve-alternative.test.ts`                   |
| Reroute waiting for review                       | Listed with its proposal and released job                     | `reroutes.test.ts`                              |
| Reroute after the proposed machine also failed   | Still shows the job the first failure released                | `reroutes.test.ts`                              |

## Events

| Scenario                                 | Expected result                   | Covered by                                                          |
| ---------------------------------------- | --------------------------------- | ------------------------------------------------------------------- |
| Same event sent twice                    | The second has no effect          | `ingest.test.ts` (also two copies at the same moment)               |
| Older event arrives after a newer one    | State is not overwritten          | `ingest.test.ts`, `machine-failure.test.ts`, `recovery.test.ts`     |
| Event retried after heartbeats continued | It is still processed             | `ingest.test.ts` (heartbeats don't move `lastSeq`)                  |
| Simulator restarts                       | Its new events are still accepted | `simulator/transport/outbox.test.ts`, `ingest.test.ts`              |
| Many events queued, or slow to deliver   | Heartbeats still go out on time   | `simulator/simulator.test.ts`, `simulator/transport/outbox.test.ts` |
| Simulator stops while waiting to retry   | One last try before it exits      | `simulator/transport/outbox.test.ts`                                |
| Simulator's `INGEST_TOKEN` is wrong      | One error that names the token    | `simulator/simulator.test.ts`                                       |

## Commands

| Scenario                                  | Expected result                      | Covered by                                               |
| ----------------------------------------- | ------------------------------------ | -------------------------------------------------------- |
| Heartbeat response lost                   | Command resent, job started once     | `ingest.test.ts`, `simulator/simulator.test.ts`          |
| Machine fails with a command pending      | Command `CANCELLED`, never delivered | `reroute.test.ts`, `ingest.test.ts`                      |
| Machine still busy at next `plannedStart` | Start waits until it is `IDLE`       | `dispatcher.test.ts`, `simulator/domain/machine.test.ts` |
| Approved job's `plannedStart` arrives     | Exactly one `START_JOB`, sent once   | `dispatcher.test.ts`                                     |
| Machine fails while a job is dispatched   | No `START_JOB` left open on it       | `dispatcher.test.ts`                                     |
| `plannedStart` passed while backend down  | Started late, with a warning         | `dispatcher.test.ts`                                     |

## Jobs

| Scenario                                        | Expected result                                        | Covered by           |
| ----------------------------------------------- | ------------------------------------------------------ | -------------------- |
| Machine starts a job                            | Job `RUNNING`, order `IN_PRODUCTION`, machine busy     | `job-events.test.ts` |
| Machine finishes a job                          | Job and order `COMPLETE`, machine `IDLE`               | `job-events.test.ts` |
| Next job due while the machine is busy          | Started only after `JOB_COMPLETED`                     | `job-events.test.ts` |
| `JOB_STARTED` was stale, `JOB_COMPLETED` not    | Counts as started and completed; `START_JOB` confirmed | `job-events.test.ts` |
| Machine starts a job that was moved             | Exactly one `CANCEL_JOB` queued                        | `job-events.test.ts` |
| Running job stopped (reset mid-job)             | Job `RELEASED`, order rerouted                         | `job-events.test.ts` |
| Machine fails mid-job                           | `IN_PRODUCTION` order rerouted                         | `job-events.test.ts` |
| Event for a job the machine doesn't have        | Nothing changes                                        | `job-events.test.ts` |
| Machine restarted mid-job, reports no job       | After the grace period: job `RELEASED`, order rerouted | `job-events.test.ts` |
| `JOB_COMPLETED` late, heartbeats already `IDLE` | Completes normally within the grace period             | `job-events.test.ts` |
| A job's whole life, moved once                  | Made exactly once, consistent after every step         | `job-events.test.ts` |

## Failure

| Scenario                                | Expected result                                                        | Covered by                                   |
| --------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| Machine fails mid-job                   | Job `RELEASED`, reroute proposed, slot held                            | `reroute.test.ts`                            |
| Same failure event sent twice           | Nothing changes the second time                                        | `reroute.test.ts`, `machine-failure.test.ts` |
| Machine with several future jobs fails  | All released, earliest deadline routed first                           | `reroute.test.ts`                            |
| Fails while a proposal on it is pending | `SUPERSEDED`, its hold cancelled                                       | `reroute.test.ts`                            |
| Crash midway through failure handling   | Full rollback, and the retry works                                     | `failure-races.test.ts`                      |
| Crash while rerouting one of many       | The others are rerouted; that one stays `BLOCKED` until the next retry | `failure-races.test.ts`                      |
| Reroute booking clashes                 | Only that order is redone                                              | `failure-races.test.ts`                      |
| No alternative machine                  | `BLOCKED` with a reason, job kept                                      | `reroute.test.ts`                            |
| Reroute approved                        | Work moves with no overlap, restarts in full                           | `failure-scenarios.test.ts`                  |
| Reroute rejected                        | Hold cancelled, order `DRAFT`                                          | `decisions.test.ts`                          |
| Failure during routing and approvals    | No work left on the failed machine, consistent                         | `concurrency.test.ts` (stress)               |
| The whole story, start to finish        | Consistent after every step                                            | `failure-scenarios.test.ts`                  |

## Offline and recovery

| Scenario                              | Expected result                                                     | Covered by                                   |
| ------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------- |
| Heartbeats stop                       | `OFFLINE`, same reroute as a failure                                | `machine-failure.test.ts`, `reroute.test.ts` |
| Machine died before a backend restart | `OFFLINE`, though its last heartbeat looks like it is in the future | `machine-failure.test.ts`                    |
| Machine was actually still running    | Late completion changes nothing, `CANCEL_JOB` sent                  | `reroute.test.ts`, `job-events.test.ts`      |
| Machine reset                         | Eligible again, `BLOCKED` orders retried                            | `recovery.test.ts`                           |
| Retry still finds no machine          | Order stays `BLOCKED`; no duplicate "no eligible machine" decision  | `recovery.test.ts`                           |

## Site down

| Scenario                                  | Expected result                       | Covered by                  |
| ----------------------------------------- | ------------------------------------- | --------------------------- |
| Site set down while unreachable           | Work rerouted without `FAIL` arriving | `recovery.test.ts`          |
| Heartbeat from a machine at a down site   | It stays unavailable                  | `recovery.test.ts`          |
| Failure arrives after a site already fell | Nothing is released twice             | `failure-scenarios.test.ts` |

## Operator actions

| Scenario                               | Expected result                                   | Covered by         |
| -------------------------------------- | ------------------------------------------------- | ------------------ |
| Fail an `IDLE` or `RUNNING` machine    | `FAIL` queued; status unchanged until it confirms | `machines.test.ts` |
| Fail an `ERROR` or `OFFLINE` machine   | 409, nothing queued                               | `machines.test.ts` |
| Fail clicked twice, or twice at once   | One `FAIL`                                        | `machines.test.ts` |
| Reset a machine that is not in `ERROR` | 409                                               | `machines.test.ts` |

## Schedule timeline

| Scenario                                | Expected result                                      | Covered by         |
| --------------------------------------- | ---------------------------------------------------- | ------------------ |
| Jobs inside or across either edge       | Included, by planned start                           | `schedule.test.ts` |
| Jobs outside, or only touching an edge  | Left out                                             | `schedule.test.ts` |
| Finished, released and cancelled jobs   | `COMPLETE` and `RELEASED` kept; `CANCELLED` left out | `schedule.test.ts` |
| Job still running after its planned end | Included, even before the window                     | `schedule.test.ts` |
| Machine with nothing in the window      | Still listed, with no jobs                           | `schedule.test.ts` |
| Missing, reversed or over-14-day window | 400                                                  | `schedule.test.ts` |

## Seed

| Scenario                      | Expected result                               | Covered by     |
| ----------------------------- | --------------------------------------------- | -------------- |
| Seed a database that has data | All data replaced; deadlines counted from now | `seed.test.ts` |
| Seed                          | One `RESET` command per machine               | `seed.test.ts` |

## Demo reset

| Scenario                                      | Expected result                                            | Covered by                      |
| --------------------------------------------- | ---------------------------------------------------------- | ------------------------------- |
| Reset while the clock is far ahead            | Seed's data only; the clock starts over at the real time   | `demo.test.ts`                  |
| Reset                                         | One `RESET` command per machine                            | `demo.test.ts`                  |
| Machine still running a job the reset deleted | Gets the `RESET`, confirms, and is `IDLE` again            | `demo.test.ts`                  |
| Two resets at the same moment                 | One runs, the other gets 409                               | `demo.test.ts`                  |
| Reset turned off (`DEMO_RESET_ENABLED=false`) | 404, and nothing changes                                   | `demo.test.ts`                  |
| Heartbeat                                     | The answer carries the clock                               | `ingest.test.ts`                |
| Clock starts over while a simulator runs      | It follows from the next heartbeat; jobs keep their length | `simulator/simulator.test.ts`   |
| Clock starts over while a job runs            | The job keeps its remaining time                           | `simulator/simulator.test.ts`   |
| `sim:all` starts a simulator                  | With the machine's site and id, at the same API            | `simulator/config/args.test.ts` |
