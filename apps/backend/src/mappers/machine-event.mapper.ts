import type { SiteEvent } from '@factorymustgrow/shared';
import type { MachineEvent } from '../generated/prisma/client.js';

// Database record → API response.
export function toSiteEvent(record: MachineEvent): SiteEvent {
  return {
    id: record.id,
    machineId: record.machineId,
    type: record.type,
    seq: record.seq.toString(),
    jobId: jobIdOf(record.payload),
    receivedAt: record.receivedAt.toISOString(),
    stale: record.stale,
  };
}

// The payload was validated on the way in (MachineEventRequestSchema), but it is stored as
// JSON, so it is read back carefully.
function jobIdOf(payload: MachineEvent['payload']): string | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const { jobId } = payload;
  return typeof jobId === 'string' ? jobId : null;
}
