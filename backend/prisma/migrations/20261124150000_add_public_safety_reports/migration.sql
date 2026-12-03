CREATE TYPE "SafetyReportCategory" AS ENUM (
    'SUSPECTED_COUNTERFEIT',
    'PACKAGING_TAMPERING',
    'BATCH_MISMATCH',
    'RECALL_CONCERN',
    'OTHER'
);

CREATE TYPE "SafetyReportStatus" AS ENUM (
    'OPEN',
    'UNDER_REVIEW',
    'REFERRED',
    'CLOSED'
);

CREATE TABLE "SafetyReport" (
    "id" UUID NOT NULL,
    "category" "SafetyReportCategory" NOT NULL,
    "batchIdentifier" VARCHAR(128),
    "description" TEXT NOT NULL,
    "status" "SafetyReportStatus" NOT NULL DEFAULT 'OPEN',
    "reviewerUserId" UUID,
    "reviewerNotes" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SafetyReport_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SafetyReport_reviewerUserId_fkey"
        FOREIGN KEY ("reviewerUserId") REFERENCES "User"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "SafetyReport_status_createdAt_idx"
    ON "SafetyReport"("status", "createdAt");
CREATE INDEX "SafetyReport_batchIdentifier_idx"
    ON "SafetyReport"("batchIdentifier");

CREATE TABLE "SafetyReportReview" (
    "id" UUID NOT NULL,
    "safetyReportId" UUID NOT NULL,
    "reviewerUserId" UUID NOT NULL,
    "status" "SafetyReportStatus" NOT NULL,
    "notes" TEXT NOT NULL,
    "reviewedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SafetyReportReview_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SafetyReportReview_safetyReportId_fkey"
        FOREIGN KEY ("safetyReportId") REFERENCES "SafetyReport"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SafetyReportReview_reviewerUserId_fkey"
        FOREIGN KEY ("reviewerUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "SafetyReportReview_safetyReportId_reviewedAt_idx"
    ON "SafetyReportReview"("safetyReportId", "reviewedAt");
