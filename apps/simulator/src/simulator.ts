// One machine: the state machine plus its link to the backend. tick() runs once per real
// second; the run loop lives in index.ts.
import type { MachineCommand } from '@factorymustgrow/shared';
import type { Logger } from 'pino';
import { ApiError, type BackendApi } from './transport/api-client.js';
import type { BackendClock } from './domain/clock.js';
import { initialState, step, type MachineInput, type MachineState } from './domain/machine.js';
import type { Outbox } from './transport/outbox.js';

export const TICK_MS = 1_000;
// Real time a tick may spend starting event sends before its heartbeat; the rest wait for the
// next tick. One slow send can run past it, until the 5-second request timeout, so heartbeats
// are at most about 7 seconds apart, within the backend's 10-second timeout.
export const EVENT_BUDGET_MS = 1_000;
// A clock reading further than this many real seconds' worth of simulated time from the
// estimate means the backend's clock jumped; less is just request delay.
export const CLOCK_JUMP_REAL_MS = 10_000;

export interface SimulatorOptions {
  machineId: string;
  api: BackendApi;
  clock: BackendClock;
  outbox: Outbox;
  logger: Logger;
  realNow?: () => number;
}

// Why the last heartbeat failed, so each kind of failure is logged once, not every second.
type HeartbeatProblem = 'none' | 'unreachable' | 'unauthorized';

export class Simulator {
  private machineState: MachineState = initialState;
  // Commands already carried out. The backend resends a command until its event arrives.
  private readonly seenCommandIds = new Set<string>();
  private heartbeatProblem: HeartbeatProblem = 'none';

  private readonly machineId: string;
  private readonly api: BackendApi;
  private readonly clock: BackendClock;
  private readonly outbox: Outbox;
  private readonly logger: Logger;
  private readonly realNow: () => number;

  constructor(options: SimulatorOptions) {
    this.machineId = options.machineId;
    this.api = options.api;
    this.clock = options.clock;
    this.outbox = options.outbox;
    this.logger = options.logger;
    this.realNow = options.realNow ?? Date.now;
  }

  get state(): MachineState {
    return this.machineState;
  }

  async tick(): Promise<void> {
    this.apply({ kind: 'tick', now: this.simulatedNow() });
    // Events first, so the backend usually hears about a finished job before the heartbeat
    // that reports the machine IDLE. When events are slow the heartbeat may go first; the
    // backend gives a job missing from heartbeats a grace period before counting it as lost.
    await this.outbox.flush({ until: this.realNow() + EVENT_BUDGET_MS });

    const commands = await this.heartbeat();
    for (const command of commands) this.handle(command);
    // The commands' events go at the start of the next tick, still before the next heartbeat.
    // Sending them here too could put two slow sends between two heartbeats.
  }

  // Sends the heartbeat and returns the commands in its answer. The answer also carries the
  // backend's clock, read here every second, so a clock that starts over (the backend
  // restarted, or the demo was reset) is followed at once. Otherwise a job started just after
  // would be timed against the old clock, and could run for hours too long.
  private async heartbeat(): Promise<MachineCommand[]> {
    const state = this.machineState;
    try {
      const { commands, clock } = await this.api.heartbeat(this.machineId, {
        state: state.status,
        jobId: state.status === 'RUNNING' ? state.jobId : null,
      });
      this.followClockJump(this.clock.update(clock));
      if (this.heartbeatProblem !== 'none') this.logger.info('Heartbeat delivered again');
      this.heartbeatProblem = 'none';
      return commands;
    } catch (err) {
      const problem =
        err instanceof ApiError && err.status === 401 ? 'unauthorized' : 'unreachable';
      if (problem !== this.heartbeatProblem) {
        if (problem === 'unauthorized') {
          // It won't fix itself: the two tokens differ until someone changes one.
          this.logger.error(
            { err: describe(err) },
            "The backend refused INGEST_TOKEN. Set it to the backend's INGEST_TOKEN and restart the simulator",
          );
        } else {
          this.logger.warn({ err: describe(err) }, 'Heartbeat failed, will keep trying');
        }
      }
      this.heartbeatProblem = problem;
      return [];
    }
  }

  // When the backend's clock jumps (it restarted, so its clock started over), a running job
  // keeps the time it had left. Its end would otherwise stay on the old clock: after a jump
  // back of hours the machine would stay RUNNING for hours.
  private followClockJump(jumpMs: number): void {
    const state = this.machineState;
    if (Math.abs(jumpMs) <= CLOCK_JUMP_REAL_MS * this.clock.scale) return;
    if (state.status !== 'RUNNING') return;

    this.machineState = { ...state, endsAt: state.endsAt + jumpMs };
    this.logger.info(
      { jumpMs, endsAt: new Date(this.machineState.endsAt).toISOString() },
      "The backend's clock jumped; the running job keeps its remaining time",
    );
  }

  private handle(command: MachineCommand): void {
    if (this.seenCommandIds.has(command.id)) return;

    const applied = this.apply({ kind: 'command', command, now: this.simulatedNow() });
    if (applied) {
      this.seenCommandIds.add(command.id);
      this.logger.info({ command }, 'Command carried out');
    }
  }

  private apply(input: MachineInput): boolean {
    const before = this.machineState;
    const { state, events, applied } = step(before, input);

    this.machineState = state;
    for (const event of events) this.outbox.add(event);

    if (state.status !== before.status) {
      this.logger.info(
        {
          from: before.status,
          to: state.status,
          simulatedNow: new Date(input.now).toISOString(),
          ...(state.status === 'RUNNING' ? { endsAt: new Date(state.endsAt).toISOString() } : {}),
        },
        'State changed',
      );
    }
    return applied;
  }

  // The backend's simulated time, in ms since the epoch.
  private simulatedNow(): number {
    return this.clock.now().getTime();
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
