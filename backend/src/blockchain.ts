import { createHash } from 'node:crypto';
import type { AuditEvent } from '@prisma/client';
import { evaluateFabricTransaction, fabricEnabled, submitFabricTransaction } from './fabric.js';

type HashSource = Pick<AuditEvent,
  'id' | 'batchId' | 'actorUserId' | 'eventType' | 'details' | 'createdAt'>;

export function hashAuditEvent(event: HashSource): string {
  const canonicalEvent = JSON.stringify({
    id: event.id,
    batchId: event.batchId,
    actorUserId: event.actorUserId,
    eventType: event.eventType,
    details: event.details,
    createdAt: event.createdAt.toISOString(),
  });
  return `0x${createHash('sha256').update(canonicalEvent).digest('hex')}`;
}

export async function submitAuditEvent(_event: AuditEvent, _prisma: unknown) {
  // ponytail: Legacy anchor writes are superseded by supply-chain transactions that submit state and events atomically in chaincode.
  if (!fabricEnabled()) return;
}

export async function verifyAuditHash(eventHash: string): Promise<boolean | null> {
  if (!fabricEnabled()) return null;
  // ponytail: Exact event-hash lookup requires a future CouchDB rich-index query; batch history is verified by getBatchHistory.
  return eventHash ? null : null;
}

export { submitFabricTransaction };
