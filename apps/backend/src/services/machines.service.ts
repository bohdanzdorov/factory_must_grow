import type {
  ListMachinesQuery,
  Machine,
  MachineStatus,
  QueuedCommand,
} from '@factorymustgrow/shared';
import { getClock } from '../config/clock.js';
import { db, transaction } from '../config/database.js';
import { HttpError } from '../errors/http-error.js';
import { toQueuedCommand } from '../mappers/command.mapper.js';
import { toMachine } from '../mappers/machine.mapper.js';

export async function listMachines(query: ListMachinesQuery): Promise<Machine[]> {
  const records = await db.machines.findMany({ siteId: query.siteId });

  return records.map(toMachine);
}

export async function getMachine(id: string): Promise<Machine> {
  const record = await db.machines.findById(id);

  if (!record) {
    throw new HttpError(404, `Machine not found: ${id}`);
  }

  return toMachine(record);
}

// What an operator can ask a machine to do from the network map, and the statuses in which
// it makes sense. See "Operator actions" in docs/design-decisions.md.
const OPERATOR_COMMANDS: Record<
  QueuedCommand['type'],
  { allowedFrom: MachineStatus[]; refusal: (id: string, status: MachineStatus) => string }
> = {
  // Only a working machine can fail: an OFFLINE one would never receive the command, and an
  // ERROR one has already failed.
  FAIL: {
    allowedFrom: ['IDLE', 'RUNNING'],
    refusal: (id: string, status: MachineStatus) =>
      `Machine ${id} is ${status}; only an IDLE or RUNNING machine can be made to fail.`,
  },
  // Only a broken machine needs a reset. An OFFLINE one comes back with its heartbeats.
  RESET: {
    allowedFrom: ['ERROR'],
    refusal: (id: string, status: MachineStatus) =>
      `Machine ${id} is ${status}; only a machine in ERROR can be reset.`,
  },
};

// Queues a FAIL or RESET for the machine. The machine gets it with its next heartbeat; its
// status changes when it confirms (MACHINE_FAILURE or MACHINE_RESET), not here.
//
// Asking again while the first command is still open returns that command instead of
// queuing another, so a double-click is harmless. The machine row is locked first, so two
// requests at the same moment can't both find no open command.
export function queueOperatorCommand(
  id: string,
  type: QueuedCommand['type'],
): Promise<QueuedCommand> {
  const rule = OPERATOR_COMMANDS[type];

  return transaction(async (tx) => {
    const status = await tx.machines.lockForChangeAndReadStatus(id);
    if (status === null) {
      throw new HttpError(404, `Machine not found: ${id}`);
    }

    // The status is checked first, so the answer always matches the machine as it is now,
    // even when an older command is still open.
    if (!rule.allowedFrom.includes(status)) {
      throw new HttpError(409, rule.refusal(id, status));
    }

    const open = await tx.commands.findOpenOfType(id, type);
    if (open) {
      return toQueuedCommand(open, type);
    }

    const created = await tx.commands.insert({
      machineId: id,
      type,
      payload: {},
      createdAt: getClock().now(),
    });
    return toQueuedCommand(created, type);
  });
}
