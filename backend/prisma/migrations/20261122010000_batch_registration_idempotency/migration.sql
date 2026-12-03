CREATE TABLE "BatchRegistrationOperation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "batchId" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PREPARED',
    "transactionId" VARCHAR(128),
    "blockNumber" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BatchRegistrationOperation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BatchRegistrationOperation_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "BatchRegistrationOperation_organizationId_idempotencyKey_key"
    ON "BatchRegistrationOperation"("organizationId", "idempotencyKey");
CREATE INDEX "BatchRegistrationOperation_status_updatedAt_idx"
    ON "BatchRegistrationOperation"("status", "updatedAt");
