-- Slice 6.7: Slack and Microsoft Teams. Alerts about CRM events go to channels (incoming webhooks), and people use
-- /ubos in Slack or Teams to look up leads, tasks and tickets with their own UBOS permissions once they link their account.
CREATE TABLE "ChatApp" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "webhookUrlEnc" TEXT,
  "secretEnc" TEXT,
  "commandKey" TEXT NOT NULL,
  "includeDetails" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  "lastStatus" INTEGER,
  "lastError" TEXT,
  "lastSentAt" TIMESTAMP(3),
  "lastCommandAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ChatApp_commandKey_key" ON "ChatApp"("commandKey");
CREATE INDEX "ChatApp_tenantId_idx" ON "ChatApp"("tenantId");

CREATE TABLE "ChatAlert" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "appId" TEXT NOT NULL REFERENCES "ChatApp"("id") ON DELETE CASCADE,
  "workspaceId" TEXT,
  "events" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ChatAlert_tenantId_idx" ON "ChatAlert"("tenantId");
CREATE INDEX "ChatAlert_appId_idx" ON "ChatAlert"("appId");

CREATE TABLE "ChatDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "appId" TEXT NOT NULL REFERENCES "ChatApp"("id") ON DELETE CASCADE,
  "event" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "responseStatus" INTEGER,
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveredAt" TIMESTAMP(3)
);
CREATE INDEX "ChatDelivery_tenantId_idx" ON "ChatDelivery"("tenantId");
CREATE INDEX "ChatDelivery_status_nextAttemptAt_idx" ON "ChatDelivery"("status", "nextAttemptAt");
CREATE INDEX "ChatDelivery_appId_createdAt_idx" ON "ChatDelivery"("appId", "createdAt");

CREATE TABLE "ChatUserLink" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "appId" TEXT NOT NULL REFERENCES "ChatApp"("id") ON DELETE CASCADE,
  "externalUserId" TEXT NOT NULL,
  "externalName" TEXT,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "ChatUserLink_appId_externalUserId_key" ON "ChatUserLink"("appId", "externalUserId");
CREATE INDEX "ChatUserLink_tenantId_idx" ON "ChatUserLink"("tenantId");
CREATE INDEX "ChatUserLink_userId_idx" ON "ChatUserLink"("userId");

CREATE TABLE "ChatLinkCode" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ChatLinkCode_codeHash_key" ON "ChatLinkCode"("codeHash");
CREATE INDEX "ChatLinkCode_tenantId_idx" ON "ChatLinkCode"("tenantId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ChatApp', 'ChatAlert', 'ChatDelivery', 'ChatUserLink', 'ChatLinkCode']) AS t;
