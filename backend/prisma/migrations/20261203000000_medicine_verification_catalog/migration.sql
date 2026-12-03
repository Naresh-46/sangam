-- AlterTable Organization
ALTER TABLE "Organization"
  ADD COLUMN IF NOT EXISTS "address" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "countryOfOrigin" VARCHAR(80);

-- CreateTable MedicineMaster
CREATE TABLE IF NOT EXISTS "MedicineMaster" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "medicineId" VARCHAR(64) NOT NULL,
  "medicineName" VARCHAR(160) NOT NULL,
  "brandName" VARCHAR(160) NOT NULL,
  "genericName" VARCHAR(160),
  "composition" TEXT NOT NULL,
  "strength" VARCHAR(80) NOT NULL,
  "dosageForm" VARCHAR(80) NOT NULL,
  "category" VARCHAR(120) NOT NULL,
  "description" TEXT,
  "marketingAuthorization" VARCHAR(160),
  "countryOfOrigin" VARCHAR(80) NOT NULL DEFAULT 'India',
  "manufacturerId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MedicineMaster_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MedicineMaster_manufacturerId_fkey" FOREIGN KEY ("manufacturerId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "MedicineMaster_medicineId_key" ON "MedicineMaster"("medicineId");
CREATE INDEX IF NOT EXISTS "MedicineMaster_medicineName_idx" ON "MedicineMaster"("medicineName");

-- AlterTable Batch
ALTER TABLE "Batch"
  ADD COLUMN IF NOT EXISTS "medicineMasterId" UUID,
  ADD COLUMN IF NOT EXISTS "medicineId" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "brandName" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "composition" TEXT,
  ADD COLUMN IF NOT EXISTS "dosageForm" VARCHAR(80),
  ADD COLUMN IF NOT EXISTS "category" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "countryOfOrigin" VARCHAR(80),
  ADD COLUMN IF NOT EXISTS "marketingAuthorization" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "manufacturingDate" DATE,
  ADD COLUMN IF NOT EXISTS "qrCodeValue" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "verificationStatus" VARCHAR(32) NOT NULL DEFAULT 'VERIFIED',
  ADD COLUMN IF NOT EXISTS "isDemoRecord" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Batch_medicineMasterId_fkey'
  ) THEN
    ALTER TABLE "Batch" ADD CONSTRAINT "Batch_medicineMasterId_fkey"
      FOREIGN KEY ("medicineMasterId") REFERENCES "MedicineMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Batch_medicineId_key" ON "Batch"("medicineId");
CREATE UNIQUE INDEX IF NOT EXISTS "Batch_qrCodeValue_key" ON "Batch"("qrCodeValue");
CREATE INDEX IF NOT EXISTS "Batch_medicineName_idx" ON "Batch"("medicineName");
