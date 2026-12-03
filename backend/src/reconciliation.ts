import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { evaluateFabricTransaction } from './fabric.js';

type FabricBatch = {
  batchId: string;
  medicineName: string;
  strength: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  commonUse?: string | null;
  genericName?: string | null;
  documentSha256?: string | null;
  manufacturerId: string;
  currentHolderId: string;
};
type FabricTransfer = {
  transferId: string;
  batchId: string;
  fromOrganizationId: string;
  toOrganizationId: string;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  offeredAt: string;
  confirmedAt: string | null;
};
type FabricHistoryEvent = {
  eventId: string;
  ledgerTxId: string;
  batchId: string;
  eventType: string;
  details: string;
  eventHash: string;
  recordedAt: string;
};
type FabricRecall = {
  reason: string;
  severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
};
type FabricRecallAcknowledgment = {
  batchId: string;
  organizationId: string;
  status: 'PENDING' | 'ACKNOWLEDGED';
  acknowledgedAt: string | null;
};

function mirrorAuditId(transactionId: string) {
  const hex = createHash('sha256').update(transactionId).digest('hex').slice(0, 32).split('');
  hex[12] = '5';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-${hex.slice(16, 20).join('')}-${hex.slice(20).join('')}`;
}

function fabricIdentity(kind: string) {
  return kind === 'MANUFACTURER' ? 'Org1' : 'Org2';
}

export function fabricTimestamp(value: string) {
  const normalized = value.replace(/\.\d{3}\.(\d{1,9})Z$/, (_match, nanos: string) => `.${nanos.padEnd(9, '0')}Z`);
  const timestamp = new Date(normalized);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error(`Invalid Fabric timestamp: ${value}`);
  }
  return timestamp;
}

async function markRegistrationCommitted(
  prisma: PrismaClient,
  batchId: string,
  transactionId?: string,
) {
  await prisma.batchRegistrationOperation.updateMany({
    where: { batchId },
    data: {
      status: 'COMMITTED',
      ...(transactionId ? { transactionId } : {}),
    },
  });
}

export async function reconcileFabricMirrors(
  prisma: PrismaClient,
  log: Pick<Console, 'warn'> = console,
) {
  const organizations = await prisma.organization.findMany({
    select: { id: true, kind: true },
  });
  const manufacturers = organizations.filter(org => org.kind === 'MANUFACTURER');
  const organizationIds = new Set(organizations.map(org => org.id));
  const acknowledgmentsByBatch = new Map<string, FabricRecallAcknowledgment[]>();

  for (const organization of organizations) {
    const acknowledgments = await evaluateFabricTransaction(
      'getRecallAcknowledgmentsByOrganization',
      fabricIdentity(organization.kind),
      organization.id,
    ) as FabricRecallAcknowledgment[];
    for (const acknowledgment of acknowledgments) {
      const current = acknowledgmentsByBatch.get(acknowledgment.batchId) ?? [];
      current.push(acknowledgment);
      acknowledgmentsByBatch.set(acknowledgment.batchId, current);
    }
  }

  let batchCount = 0;
  let transferCount = 0;
  let auditEventCount = 0;
  let acknowledgmentCount = 0;

  for (const manufacturer of manufacturers) {
    const identity = fabricIdentity(manufacturer.kind);
    const batches = await evaluateFabricTransaction(
      'getBatchesByManufacturer',
      identity,
      manufacturer.id,
    ) as FabricBatch[];

    for (const batch of batches) {
      if (!organizationIds.has(batch.manufacturerId) || !organizationIds.has(batch.currentHolderId)) {
        log.warn(`Skipping Fabric batch ${batch.batchId}: organization mirror is missing`);
        continue;
      }

      let recall: FabricRecall | null = null;
      try {
        recall = await evaluateFabricTransaction(
          'getRecall',
          identity,
          batch.batchId,
        ) as FabricRecall;
      } catch (cause) {
        if (!(cause instanceof Error) || !cause.message.includes('Recall not found')) throw cause;
      }

      await prisma.batch.upsert({
        where: { id: batch.batchId },
        create: {
          id: batch.batchId,
          medicineName: batch.medicineName,
          strength: batch.strength,
          batchNumber: batch.batchNumber,
          expiryDate: new Date(`${batch.expiryDate}T00:00:00.000Z`),
          quantity: batch.quantity,
          commonUse: batch.commonUse ?? null,
          genericName: batch.genericName ?? null,
          documentSha256: batch.documentSha256 ?? null,
          manufacturerId: batch.manufacturerId,
          currentHolderId: batch.currentHolderId,
          recalled: recall !== null,
          recallReason: recall?.reason ?? null,
          recallSeverity: recall?.severity ?? null,
        },
        update: {
          medicineName: batch.medicineName,
          strength: batch.strength,
          batchNumber: batch.batchNumber,
          expiryDate: new Date(`${batch.expiryDate}T00:00:00.000Z`),
          quantity: batch.quantity,
          commonUse: batch.commonUse ?? null,
          genericName: batch.genericName ?? null,
          documentSha256: batch.documentSha256 ?? null,
          manufacturerId: batch.manufacturerId,
          currentHolderId: batch.currentHolderId,
          recalled: recall !== null,
          recallReason: recall?.reason ?? null,
          recallSeverity: recall?.severity ?? null,
        },
      });
      batchCount++;

      const transfers = await evaluateFabricTransaction(
        'getTransfersByBatch',
        identity,
        batch.batchId,
      ) as FabricTransfer[];
      for (const transfer of transfers) {
        if (!organizationIds.has(transfer.fromOrganizationId) || !organizationIds.has(transfer.toOrganizationId)) {
          log.warn(`Skipping Fabric transfer ${transfer.transferId}: organization mirror is missing`);
          continue;
        }
        await prisma.transfer.upsert({
          where: { id: transfer.transferId },
          create: {
            id: transfer.transferId,
            batchId: transfer.batchId,
            fromOrganizationId: transfer.fromOrganizationId,
            toOrganizationId: transfer.toOrganizationId,
            status: transfer.status,
            offeredAt: fabricTimestamp(transfer.offeredAt),
            confirmedAt: transfer.confirmedAt ? fabricTimestamp(transfer.confirmedAt) : null,
          },
          update: {
            batchId: transfer.batchId,
            fromOrganizationId: transfer.fromOrganizationId,
            toOrganizationId: transfer.toOrganizationId,
            status: transfer.status,
            offeredAt: fabricTimestamp(transfer.offeredAt),
            confirmedAt: transfer.confirmedAt ? fabricTimestamp(transfer.confirmedAt) : null,
          },
        });
        transferCount++;
      }

      const history = await evaluateFabricTransaction(
        'getBatchHistory',
        identity,
        batch.batchId,
      ) as FabricHistoryEvent[];
      for (const event of history) {
        await prisma.auditEvent.upsert({
          where: { eventHash: event.eventHash },
          create: {
            id: mirrorAuditId(event.ledgerTxId || event.eventId),
            batchId: event.batchId,
            actorUserId: null,
            eventType: event.eventType,
            details: event.details,
            createdAt: fabricTimestamp(event.recordedAt),
            eventHash: event.eventHash,
            txHash: event.ledgerTxId || event.eventId,
          },
          update: {
            batchId: event.batchId,
            eventType: event.eventType,
            details: event.details,
            createdAt: fabricTimestamp(event.recordedAt),
            txHash: event.ledgerTxId || event.eventId,
          },
        });
        auditEventCount++;
      }
      await markRegistrationCommitted(
        prisma,
        batch.batchId,
        history.find(event => event.eventType === 'REGISTERED')?.ledgerTxId,
      );

      for (const acknowledgment of acknowledgmentsByBatch.get(batch.batchId) ?? []) {
        if (!organizationIds.has(acknowledgment.organizationId)) {
          log.warn(`Skipping recall acknowledgment for ${batch.batchId}: organization mirror is missing`);
          continue;
        }
        await prisma.recallAcknowledgment.upsert({
          where: {
            recallId_orgId: {
              recallId: acknowledgment.batchId,
              orgId: acknowledgment.organizationId,
            },
          },
          create: {
            recallId: acknowledgment.batchId,
            orgId: acknowledgment.organizationId,
            status: acknowledgment.status,
            acknowledgedAt: acknowledgment.acknowledgedAt ? fabricTimestamp(acknowledgment.acknowledgedAt) : null,
          },
          update: {
            status: acknowledgment.status,
            acknowledgedAt: acknowledgment.acknowledgedAt ? fabricTimestamp(acknowledgment.acknowledgedAt) : null,
          },
        });
        acknowledgmentCount++;
      }
    }
  }

  return { batchCount, transferCount, auditEventCount, acknowledgmentCount };
}

export async function mirrorFabricBatch(
  prisma: PrismaClient,
  batch: FabricBatch,
  transactionId?: string,
) {
  const organizations = await prisma.organization.findMany({
    where: { id: { in: [batch.manufacturerId, batch.currentHolderId] } },
    select: { id: true },
  });
  if (organizations.length !== new Set([batch.manufacturerId, batch.currentHolderId]).size) {
    throw new Error(`Fabric batch ${batch.batchId} cannot be mirrored until its organizations exist in PostgreSQL`);
  }

  let recall: FabricRecall | null = null;
  try {
    recall = await evaluateFabricTransaction('getRecall', 'Org1', batch.batchId) as FabricRecall;
  } catch (cause) {
    if (!(cause instanceof Error) || !cause.message.includes('Recall not found')) throw cause;
  }
  await prisma.batch.upsert({
    where: { id: batch.batchId },
    create: {
      id: batch.batchId,
      medicineName: batch.medicineName,
      strength: batch.strength,
      batchNumber: batch.batchNumber,
      expiryDate: new Date(`${batch.expiryDate}T00:00:00.000Z`),
      quantity: batch.quantity,
      commonUse: batch.commonUse ?? null,
      genericName: batch.genericName ?? null,
      documentSha256: batch.documentSha256 ?? null,
      manufacturerId: batch.manufacturerId,
      currentHolderId: batch.currentHolderId,
      recalled: recall !== null,
      recallReason: recall?.reason ?? null,
      recallSeverity: recall?.severity ?? null,
    },
    update: {
      medicineName: batch.medicineName,
      strength: batch.strength,
      batchNumber: batch.batchNumber,
      expiryDate: new Date(`${batch.expiryDate}T00:00:00.000Z`),
      quantity: batch.quantity,
      commonUse: batch.commonUse ?? null,
      genericName: batch.genericName ?? null,
      documentSha256: batch.documentSha256 ?? null,
      manufacturerId: batch.manufacturerId,
      currentHolderId: batch.currentHolderId,
      recalled: recall !== null,
      recallReason: recall?.reason ?? null,
      recallSeverity: recall?.severity ?? null,
    },
  });

  const events = await evaluateFabricTransaction(
    'getBatchHistory',
    'Org1',
    batch.batchId,
  ) as FabricHistoryEvent[];
  for (const event of events) {
    await prisma.auditEvent.upsert({
      where: { eventHash: event.eventHash },
      create: {
        id: mirrorAuditId(event.ledgerTxId || event.eventId),
        batchId: event.batchId,
        actorUserId: null,
        eventType: event.eventType,
        details: event.details,
        createdAt: fabricTimestamp(event.recordedAt),
        eventHash: event.eventHash,
        txHash: event.ledgerTxId || event.eventId,
      },
      update: {
        batchId: event.batchId,
        eventType: event.eventType,
        details: event.details,
        createdAt: fabricTimestamp(event.recordedAt),
        txHash: event.ledgerTxId || event.eventId,
      },
    });
  }

  const registeredTransactionId = transactionId ?? events.find(event => event.eventType === 'REGISTERED')?.ledgerTxId;
  await markRegistrationCommitted(prisma, batch.batchId, registeredTransactionId);

  return {
    transactionId: registeredTransactionId,
  };
}

export function registrationPayloadHash(payload: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function newRegistrationId() {
  return randomUUID();
}
