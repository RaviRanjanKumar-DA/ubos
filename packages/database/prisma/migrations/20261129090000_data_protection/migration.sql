-- Slice 5.1: data protection (DPDP Act 2023): consent records, privacy notice and grievance contact, data requests, erasure.
CREATE TABLE "CustomerConsent" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "channel" TEXT NOT NULL, "granted" BOOLEAN NOT NULL, "source" TEXT NOT NULL,
  "purpose" TEXT, "noticeVersion" INTEGER, "ip" TEXT, "userAgent" TEXT, "byUserId" TEXT, "note" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CustomerConsent_pkey" PRIMARY KEY ("id"));
CREATE INDEX "CustomerConsent_tenantId_customerId_createdAt_idx" ON "CustomerConsent"("tenantId", "customerId", "createdAt");
CREATE TABLE "DataRequest" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT, "kind" TEXT NOT NULL, "requesterName" TEXT NOT NULL, "requesterContact" TEXT NOT NULL, "via" TEXT NOT NULL,
  "details" TEXT, "status" TEXT NOT NULL DEFAULT 'open', "dueAt" TIMESTAMP(3) NOT NULL, "outcome" TEXT, "handledById" TEXT, "completedAt" TIMESTAMP(3), "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "DataRequest_pkey" PRIMARY KEY ("id"));
CREATE INDEX "DataRequest_tenantId_status_dueAt_idx" ON "DataRequest"("tenantId", "status", "dueAt");
CREATE TABLE "PrivacySetting" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "noticeText" TEXT, "noticeUrl" TEXT, "noticeVersion" INTEGER NOT NULL DEFAULT 1, "noticeUpdatedAt" TIMESTAMP(3),
  "grievanceName" TEXT, "grievanceEmail" TEXT, "grievancePhone" TEXT, "requireFormConsent" BOOLEAN NOT NULL DEFAULT true, "responseDays" INTEGER NOT NULL DEFAULT 30,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "PrivacySetting_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "PrivacySetting_tenantId_key" ON "PrivacySetting"("tenantId");
ALTER TABLE "Customer" ADD COLUMN "erasedAt" TIMESTAMP(3), ADD COLUMN "erasedById" TEXT;
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CustomerConsent', 'DataRequest', 'PrivacySetting']) AS t;
