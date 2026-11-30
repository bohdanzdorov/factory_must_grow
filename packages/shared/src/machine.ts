import { z } from 'zod';
import { CapabilitySchema, MachineStatusSchema } from './enums.js';

export const MachineCapabilitySchema = z.object({
  capability: CapabilitySchema,
  cycleMinutesPerPart: z.number().positive(),
});
export type MachineCapability = z.infer<typeof MachineCapabilitySchema>;

export const MachineSchema = z.object({
  id: z.string(),
  siteId: z.string(),
  name: z.string(),
  status: MachineStatusSchema,
  lastHeartbeatAt: z.iso.datetime().nullable(),
  capabilities: z.array(MachineCapabilitySchema),
});
export type Machine = z.infer<typeof MachineSchema>;

export const ListMachinesQuerySchema = z.object({
  siteId: z.string().min(1).optional(),
});
export type ListMachinesQuery = z.infer<typeof ListMachinesQuerySchema>;

// Response of POST /api/machines/:id/fail and /reset: the command queued for the machine. It
// reaches the machine with its next heartbeat, and the machine's status changes only when the
// machine confirms it (MACHINE_FAILURE or MACHINE_RESET).
export const QueuedCommandSchema = z.object({
  id: z.string(),
  machineId: z.string(),
  type: z.enum(['FAIL', 'RESET']),
  createdAt: z.iso.datetime(),
});
export type QueuedCommand = z.infer<typeof QueuedCommandSchema>;
