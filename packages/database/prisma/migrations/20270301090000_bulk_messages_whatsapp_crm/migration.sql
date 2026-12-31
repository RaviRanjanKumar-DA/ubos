-- 8.40 bulk messages, 8.41 WhatsApp templates approved by Meta, 8.42 inbox with files and notes, 8.43 WhatsApp CRM.
-- Only adds: nothing saved before is changed.

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "adInfo" JSONB,
ADD COLUMN     "autoReplyAt" TIMESTAMP(3),
ADD COLUMN     "labelIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "linkId" TEXT,
ADD COLUMN     "quiet" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "waUserId" TEXT,
ADD COLUMN     "waitReminded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "waitingSince" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "answerSec" INTEGER,
ADD COLUMN     "billable" BOOLEAN,
ADD COLUMN     "errorCode" INTEGER,
ADD COLUMN     "mediaBytes" INTEGER,
ADD COLUMN     "mediaId" TEXT,
ADD COLUMN     "mediaKey" TEXT,
ADD COLUMN     "mediaName" TEXT,
ADD COLUMN     "mediaState" TEXT,
ADD COLUMN     "mediaType" TEXT,
ADD COLUMN     "ourReaction" TEXT,
ADD COLUMN     "priceCategory" TEXT,
ADD COLUMN     "quotedId" TEXT,
ADD COLUMN     "reaction" TEXT;

-- AlterTable
ALTER TABLE "MessageTemplate" ADD COLUMN     "extras" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "headerKey" TEXT,
ADD COLUMN     "headerMediaAt" TIMESTAMP(3),
ADD COLUMN     "headerMediaId" TEXT,
ADD COLUMN     "headerMediaPhone" TEXT,
ADD COLUMN     "headerName" TEXT,
ADD COLUMN     "headerType" TEXT,
ADD COLUMN     "metaId" TEXT,
ADD COLUMN     "paramNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "quality" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'approved',
ADD COLUMN     "statusReason" TEXT;

-- CreateTable
CREATE TABLE "BulkMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "templateId" TEXT,
    "fill" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT,
    "body" TEXT,
    "audience" JSONB NOT NULL,
    "skipDays" INTEGER NOT NULL DEFAULT 0,
    "perMinute" INTEGER NOT NULL DEFAULT 60,
    "dayOnly" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sendAt" TIMESTAMP(3),
    "repeat" TEXT NOT NULL DEFAULT 'none',
    "repeatUntil" TIMESTAMP(3),
    "parentId" TEXT,
    "left" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BulkMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BulkMessageRecipient" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bulkId" TEXT NOT NULL,
    "leadId" TEXT,
    "customerId" TEXT,
    "name" TEXT,
    "address" TEXT NOT NULL,
    "data" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "tries" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "messageId" TEXT,
    "conversationId" TEXT,
    "repliedAt" TIMESTAMP(3),
    "error" TEXT,
    "errorCode" INTEGER,

    CONSTRAINT "BulkMessageRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageOptOut" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageOptOut_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationNote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "welcomeOn" BOOLEAN NOT NULL DEFAULT false,
    "welcomeText" TEXT NOT NULL DEFAULT '',
    "awayOn" BOOLEAN NOT NULL DEFAULT false,
    "awayText" TEXT NOT NULL DEFAULT '',
    "hours" JSONB NOT NULL DEFAULT '{}',
    "shareChats" BOOLEAN NOT NULL DEFAULT false,
    "shareWith" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "remindMinutes" INTEGER NOT NULL DEFAULT 0,
    "closeAfterDays" INTEGER NOT NULL DEFAULT 0,
    "health" JSONB,
    "healthAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "chats" INTEGER NOT NULL DEFAULT 0,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BulkMessage_tenantId_workspaceId_createdAt_idx" ON "BulkMessage"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "BulkMessage_status_sendAt_idx" ON "BulkMessage"("status", "sendAt");

-- CreateIndex
CREATE INDEX "BulkMessageRecipient_bulkId_status_nextAt_idx" ON "BulkMessageRecipient"("bulkId", "status", "nextAt");

-- CreateIndex
CREATE INDEX "BulkMessageRecipient_tenantId_address_sentAt_idx" ON "BulkMessageRecipient"("tenantId", "address", "sentAt");

-- CreateIndex
CREATE INDEX "BulkMessageRecipient_tenantId_conversationId_idx" ON "BulkMessageRecipient"("tenantId", "conversationId");

-- CreateIndex
CREATE INDEX "BulkMessageRecipient_tenantId_customerId_idx" ON "BulkMessageRecipient"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "BulkMessageRecipient_bulkId_address_key" ON "BulkMessageRecipient"("bulkId", "address");

-- CreateIndex
CREATE UNIQUE INDEX "MessageOptOut_tenantId_channel_address_key" ON "MessageOptOut"("tenantId", "channel", "address");

-- CreateIndex
CREATE INDEX "ConversationNote_tenantId_conversationId_idx" ON "ConversationNote"("tenantId", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppSetting_tenantId_key" ON "WhatsAppSetting"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppLink_tenantId_code_key" ON "WhatsAppLink"("tenantId", "code");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_waUserId_idx" ON "Conversation"("tenantId", "waUserId");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_waitingSince_idx" ON "Conversation"("tenantId", "waitingSince");

-- CreateIndex
CREATE INDEX "Message_tenantId_mediaState_idx" ON "Message"("tenantId", "mediaState");

-- CreateIndex
CREATE INDEX "Message_tenantId_broadcastId_idx" ON "Message"("tenantId", "broadcastId");

-- AddForeignKey
ALTER TABLE "BulkMessageRecipient" ADD CONSTRAINT "BulkMessageRecipient_bulkId_fkey" FOREIGN KEY ("bulkId") REFERENCES "BulkMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationNote" ADD CONSTRAINT "ConversationNote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['BulkMessage','BulkMessageRecipient','MessageOptOut','ConversationNote','WhatsAppSetting','WhatsAppLink']) AS t;

-- Two services of their own on the licence. Whoever has the parent module today gets them.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.bulk_messages' FROM "PlanFeature" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.bulk_messages', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.whatsapp_crm' FROM "PlanFeature" WHERE "featureKey" = 'module.whatsapp'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.whatsapp_crm', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.whatsapp'
ON CONFLICT DO NOTHING;
