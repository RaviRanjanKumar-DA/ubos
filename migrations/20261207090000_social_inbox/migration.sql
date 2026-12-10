-- Slice 5.8: Messenger and Instagram in the inbox; saved replies.
ALTER TABLE "MetaPage" ADD COLUMN "messaging" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "igAccountId" TEXT, ADD COLUMN "igUsername" TEXT;
CREATE INDEX "MetaPage_igAccountId_idx" ON "MetaPage"("igAccountId");
ALTER TABLE "Conversation" ADD COLUMN "contactName" TEXT, ADD COLUMN "accountId" TEXT;
CREATE TABLE "QuickReply" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT, "title" TEXT NOT NULL, "body" TEXT NOT NULL, "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "QuickReply_pkey" PRIMARY KEY ("id"));
CREATE INDEX "QuickReply_tenantId_workspaceId_isArchived_idx" ON "QuickReply"("tenantId", "workspaceId", "isArchived");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['QuickReply']) AS t;
