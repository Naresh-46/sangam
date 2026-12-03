ALTER TABLE "BatchRegistrationOperation"
    ADD COLUMN "registrationKey" VARCHAR(100);

UPDATE "BatchRegistrationOperation" AS operation
SET "registrationKey" = LOWER(batch."batchNumber")
FROM "Batch" AS batch
WHERE operation."batchId" = batch."id";

WITH duplicate_keys AS (
    SELECT "id",
           ROW_NUMBER() OVER (
               PARTITION BY "organizationId", "registrationKey"
               ORDER BY "createdAt", "id"
           ) AS position
    FROM "BatchRegistrationOperation"
    WHERE "registrationKey" IS NOT NULL
)
UPDATE "BatchRegistrationOperation" AS operation
SET "registrationKey" = NULL
FROM duplicate_keys
WHERE operation."id" = duplicate_keys."id"
  AND duplicate_keys.position > 1;

CREATE UNIQUE INDEX "BatchRegistrationOperation_organizationId_registrationKey_key"
    ON "BatchRegistrationOperation"("organizationId", "registrationKey");
