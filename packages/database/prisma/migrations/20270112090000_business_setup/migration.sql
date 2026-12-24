-- Start a business (8.1): registrations, document locker, filing dates. New tables only.
CREATE TABLE "BusinessProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "supply" TEXT NOT NULL,
    "turnoverLakh" INTEGER NOT NULL DEFAULT 0,
    "employees" INTEGER NOT NULL DEFAULT 0,
    "interstate" BOOLEAN NOT NULL DEFAULT false,
    "marketplace" BOOLEAN NOT NULL DEFAULT false,
    "food" BOOLEAN NOT NULL DEFAULT false,
    "importExport" BOOLEAN NOT NULL DEFAULT false,
    "premises" BOOLEAN NOT NULL DEFAULT false,
    "gstScheme" TEXT NOT NULL DEFAULT 'none',
    "deductsTds" BOOLEAN NOT NULL DEFAULT false,
    "taxAudit" BOOLEAN NOT NULL DEFAULT false,
    "startedOn" TEXT,
    "trackFrom" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessStepState" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "note" TEXT,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessStepState_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "numberEnc" TEXT,
    "numberLast4" TEXT,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "expiresOn" TEXT,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessDue" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "firstOn" TEXT NOT NULL,
    "repeat" TEXT NOT NULL DEFAULT 'none',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessDue_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BusinessFiling" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "dueOn" TEXT NOT NULL,
    "doneOn" TEXT NOT NULL,
    "reference" TEXT,
    "doneById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessFiling_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BusinessProfile_tenantId_key" ON "BusinessProfile"("tenantId");

CREATE UNIQUE INDEX "BusinessStepState_tenantId_key_key" ON "BusinessStepState"("tenantId", "key");

CREATE INDEX "BusinessDocument_tenantId_expiresOn_idx" ON "BusinessDocument"("tenantId", "expiresOn");

CREATE INDEX "BusinessDue_tenantId_idx" ON "BusinessDue"("tenantId");

CREATE UNIQUE INDEX "BusinessFiling_tenantId_key_key" ON "BusinessFiling"("tenantId", "key");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['BusinessProfile','BusinessStepState','BusinessDocument','BusinessDue','BusinessFiling']) AS t;
