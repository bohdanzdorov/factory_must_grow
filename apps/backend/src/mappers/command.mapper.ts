import {
  MachineCommandSchema,
  type MachineCommand,
  type QueuedCommand,
} from '@factorymustgrow/shared';
import type { Command } from '../generated/prisma/client.js';

// Database record → command in a heartbeat response. The payload is JSON in the database,
// so it is checked against the shared schema; returns null if the stored command is invalid.
export function toMachineCommand(record: Command): MachineCommand | null {
  const parsed = MachineCommandSchema.safeParse({
    id: record.id,
    type: record.type,
    payload: record.payload,
  });

  return parsed.success ? parsed.data : null;
}

// Database record → API response for a command an operator queued. `type` is passed in
// because the record's type is any CommandType, while an operator can only queue these two.
export function toQueuedCommand(record: Command, type: QueuedCommand['type']): QueuedCommand {
  return {
    id: record.id,
    machineId: record.machineId,
    type,
    createdAt: record.createdAt.toISOString(),
  };
}
