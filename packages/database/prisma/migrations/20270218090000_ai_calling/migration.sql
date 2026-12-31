-- 8.38 AI calling: AI callers that answer the phone, hand over to a person, and ring customers of a campaign.
ALTER TABLE "CallCampaign" ADD COLUMN "aiCallerId" TEXT,
ADD COLUMN "aiMessage" TEXT;

CREATE TABLE "AiCallSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "keyEnc" TEXT NOT NULL,
    "keyHint" TEXT NOT NULL,
    "secretEnc" TEXT NOT NULL,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCallSetting_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AiCaller" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "extraLanguages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tone" TEXT NOT NULL DEFAULT 'friendly',
    "greeting" TEXT,
    "knowledge" TEXT NOT NULL DEFAULT '',
    "handoverIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "helpFrom" INTEGER NOT NULL DEFAULT 10,
    "helpTo" INTEGER NOT NULL DEFAULT 19,
    "answersCalls" BOOLEAN NOT NULL DEFAULT false,
    "phoneNumberId" TEXT,
    "phoneNumber" TEXT,
    "telephony" TEXT,
    "maxMinutes" INTEGER NOT NULL DEFAULT 5,
    "parallel" INTEGER NOT NULL DEFAULT 3,
    "callsPerDay" INTEGER NOT NULL DEFAULT 300,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "providerInId" TEXT,
    "providerOutId" TEXT,
    "syncedAt" TIMESTAMP(3),
    "syncError" TEXT,
    "syncHash" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCaller_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AiCallerCall" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "aiCallerId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "executionId" TEXT,
    "campaignId" TEXT,
    "itemId" TEXT,
    "leadId" TEXT,
    "customerId" TEXT,
    "phone" TEXT NOT NULL DEFAULT '',
    "isTest" BOOLEAN NOT NULL DEFAULT false,
    "sales" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'dialing',
    "checkAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "solved" BOOLEAN,
    "optOut" BOOLEAN NOT NULL DEFAULT false,
    "handedTo" TEXT,
    "handedOk" BOOLEAN,
    "callRowId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "AiCallerCall_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AiCallSetting_tenantId_key" ON "AiCallSetting"("tenantId");
CREATE INDEX "AiCaller_tenantId_workspaceId_idx" ON "AiCaller"("tenantId", "workspaceId");
CREATE INDEX "AiCaller_providerInId_idx" ON "AiCaller"("providerInId");
CREATE INDEX "AiCallerCall_status_checkAt_idx" ON "AiCallerCall"("status", "checkAt");
CREATE INDEX "AiCallerCall_tenantId_aiCallerId_createdAt_idx" ON "AiCallerCall"("tenantId", "aiCallerId", "createdAt");
CREATE INDEX "AiCallerCall_tenantId_customerId_createdAt_idx" ON "AiCallerCall"("tenantId", "customerId", "createdAt");
CREATE INDEX "AiCallerCall_tenantId_campaignId_idx" ON "AiCallerCall"("tenantId", "campaignId");
CREATE UNIQUE INDEX "AiCallerCall_tenantId_executionId_key" ON "AiCallerCall"("tenantId", "executionId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AiCallSetting', 'AiCaller', 'AiCallerCall']) AS t;

-- A service of its own on the licence. Whoever has Follow-ups & Calling today gets it (it needs the customer's own voice account to do anything).
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.ai_calls' FROM "PlanFeature" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.ai_calls', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
