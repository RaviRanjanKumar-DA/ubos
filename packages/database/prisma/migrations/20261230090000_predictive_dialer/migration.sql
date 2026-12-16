-- Slice 7.6: predictive dialer.
ALTER TABLE "CallCampaign" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'preview', ADD COLUMN "pacing" DOUBLE PRECISION NOT NULL DEFAULT 1.5,
  ADD COLUMN "maxAbandonPct" INTEGER NOT NULL DEFAULT 3, ADD COLUMN "ringSec" INTEGER NOT NULL DEFAULT 25,
  ADD COLUMN "callFrom" INTEGER NOT NULL DEFAULT 10, ADD COLUMN "callTo" INTEGER NOT NULL DEFAULT 19;

CREATE TABLE "DialerSetting" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "url" TEXT, "keyEnc" TEXT, "fromNumber" TEXT, "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "updatedById" TEXT, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DialerSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DialerSetting_tenantId_key" ON "DialerSetting"("tenantId");

CREATE TABLE "DialerAgent" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "campaignId" TEXT NOT NULL, "agentId" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'ready',
  "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "attemptId" TEXT,
  CONSTRAINT "DialerAgent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DialerAgent_tenantId_agentId_key" ON "DialerAgent"("tenantId", "agentId");
CREATE INDEX "DialerAgent_status_campaignId_idx" ON "DialerAgent"("status", "campaignId");

CREATE TABLE "DialerAttempt" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "campaignId" TEXT NOT NULL, "itemId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "phone" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'dialing', "providerCallId" TEXT, "agentId" TEXT, "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredAt" TIMESTAMP(3), "endedAt" TIMESTAMP(3), "talkSec" INTEGER NOT NULL DEFAULT 0, "callId" TEXT, "error" TEXT,
  CONSTRAINT "DialerAttempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DialerAttempt_status_startedAt_idx" ON "DialerAttempt"("status", "startedAt");
CREATE INDEX "DialerAttempt_tenantId_campaignId_startedAt_idx" ON "DialerAttempt"("tenantId", "campaignId", "startedAt");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['DialerSetting', 'DialerAgent', 'DialerAttempt']) AS t;
