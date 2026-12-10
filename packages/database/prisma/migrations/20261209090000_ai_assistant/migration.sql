-- Slice 5.10: AI assistant (organization's own Claude key), call summaries, usage log.
ALTER TABLE "Call" ADD COLUMN "transcript" TEXT, ADD COLUMN "aiSummary" TEXT, ADD COLUMN "aiSentiment" TEXT, ADD COLUMN "aiIntent" TEXT,
  ADD COLUMN "aiNextSteps" TEXT[] DEFAULT ARRAY[]::TEXT[], ADD COLUMN "summarizedAt" TIMESTAMP(3);
CREATE TABLE "AiSetting" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "provider" TEXT NOT NULL DEFAULT 'anthropic', "apiKeyEnc" TEXT, "keyHint" TEXT,
  "model" TEXT NOT NULL DEFAULT 'claude-opus-5-5', "isEnabled" BOOLEAN NOT NULL DEFAULT false, "monthlyLimit" INTEGER NOT NULL DEFAULT 500,
  "updatedById" TEXT, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AiSetting_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "AiSetting_tenantId_key" ON "AiSetting"("tenantId");
CREATE TABLE "AiRequest" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "userId" TEXT, "feature" TEXT NOT NULL, "model" TEXT NOT NULL, "status" TEXT NOT NULL,
  "leadId" TEXT, "callId" TEXT, "inputTokens" INTEGER NOT NULL DEFAULT 0, "outputTokens" INTEGER NOT NULL DEFAULT 0, "error" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AiRequest_pkey" PRIMARY KEY ("id"));
CREATE INDEX "AiRequest_tenantId_at_idx" ON "AiRequest"("tenantId", "at");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AiSetting', 'AiRequest']) AS t;
