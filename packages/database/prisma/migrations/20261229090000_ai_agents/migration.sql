-- Slice 7.2: AI agents (CRM task agents with limits and approvals) and the AI voice agent.
ALTER TABLE "AiSetting" ADD COLUMN "voiceUrl" TEXT, ADD COLUMN "voiceKeyEnc" TEXT, ADD COLUMN "voiceFrom" TEXT;

CREATE TABLE "AiAgent" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "name" TEXT NOT NULL, "goal" TEXT NOT NULL,
  "tools" TEXT[], "askFirst" TEXT[], "trigger" TEXT NOT NULL DEFAULT 'manual', "staleDays" INTEGER, "onlyStageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "maxSteps" INTEGER NOT NULL DEFAULT 8, "runsPerDay" INTEGER NOT NULL DEFAULT 50, "runAsUserId" TEXT NOT NULL, "voice" JSONB,
  "callsPerDay" INTEGER NOT NULL DEFAULT 20, "callFrom" INTEGER NOT NULL DEFAULT 10, "callTo" INTEGER NOT NULL DEFAULT 19,
  "isActive" BOOLEAN NOT NULL DEFAULT true, "lastSweepAt" TIMESTAMP(3), "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiAgent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiAgent_tenantId_workspaceId_idx" ON "AiAgent"("tenantId", "workspaceId");

CREATE TABLE "AiAgentRun" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "agentId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "leadId" TEXT NOT NULL,
  "trigger" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'queued', "steps" INTEGER NOT NULL DEFAULT 0,
  "inputTokens" INTEGER NOT NULL DEFAULT 0, "outputTokens" INTEGER NOT NULL DEFAULT 0, "summary" TEXT, "error" TEXT, "context" JSONB,
  "startedById" TEXT, "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "startedAt" TIMESTAMP(3), "endedAt" TIMESTAMP(3),
  CONSTRAINT "AiAgentRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiAgentRun_status_queuedAt_idx" ON "AiAgentRun"("status", "queuedAt");
CREATE INDEX "AiAgentRun_tenantId_agentId_queuedAt_idx" ON "AiAgentRun"("tenantId", "agentId", "queuedAt");
CREATE INDEX "AiAgentRun_tenantId_leadId_idx" ON "AiAgentRun"("tenantId", "leadId");

CREATE TABLE "AiAgentAction" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "runId" TEXT NOT NULL, "agentId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL,
  "tool" TEXT NOT NULL, "input" JSONB NOT NULL, "status" TEXT NOT NULL, "result" JSONB, "error" TEXT,
  "decidedById" TEXT, "decidedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiAgentAction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiAgentAction_tenantId_status_idx" ON "AiAgentAction"("tenantId", "status");
CREATE INDEX "AiAgentAction_runId_idx" ON "AiAgentAction"("runId");

CREATE TABLE "AiVoiceCall" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "agentId" TEXT NOT NULL, "runId" TEXT, "actionId" TEXT, "workspaceId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "phone" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'queued',
  "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "providerCallId" TEXT, "durationSec" INTEGER NOT NULL DEFAULT 0,
  "answers" JSONB, "callRowId" TEXT, "error" TEXT, "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "endedAt" TIMESTAMP(3),
  CONSTRAINT "AiVoiceCall_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiVoiceCall_status_notBefore_idx" ON "AiVoiceCall"("status", "notBefore");
CREATE INDEX "AiVoiceCall_tenantId_customerId_createdAt_idx" ON "AiVoiceCall"("tenantId", "customerId", "createdAt");
CREATE INDEX "AiVoiceCall_tenantId_agentId_createdAt_idx" ON "AiVoiceCall"("tenantId", "agentId", "createdAt");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AiAgent', 'AiAgentRun', 'AiAgentAction', 'AiVoiceCall']) AS t;
