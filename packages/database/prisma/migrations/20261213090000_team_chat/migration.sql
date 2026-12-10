-- Slice 5.15: team chat and video meetings.
CREATE TABLE "ChatChannel" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "kind" TEXT NOT NULL, "name" TEXT, "workspaceId" TEXT, "teamId" TEXT,
  "recordType" TEXT, "recordId" TEXT, "dmKey" TEXT, "topic" TEXT, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT, "lastMessageAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ChatChannel_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ChatChannel_tenantId_kind_idx" ON "ChatChannel"("tenantId", "kind");
CREATE INDEX "ChatChannel_tenantId_recordType_recordId_idx" ON "ChatChannel"("tenantId", "recordType", "recordId");
-- One automatic channel per business line and per team, one chat per record, one DM per pair.
CREATE UNIQUE INDEX "ChatChannel_one_workspace" ON "ChatChannel"("tenantId", "workspaceId") WHERE "kind" = 'workspace';
CREATE UNIQUE INDEX "ChatChannel_one_team" ON "ChatChannel"("tenantId", "teamId") WHERE "kind" = 'team';
CREATE UNIQUE INDEX "ChatChannel_one_record" ON "ChatChannel"("tenantId", "recordType", "recordId") WHERE "kind" = 'record';
CREATE UNIQUE INDEX "ChatChannel_one_dm" ON "ChatChannel"("tenantId", "dmKey") WHERE "kind" = 'dm';

CREATE TABLE "ChatMember" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "channelId" TEXT NOT NULL, "userId" TEXT NOT NULL, "isMember" BOOLEAN NOT NULL DEFAULT true,
  "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "leftAt" TIMESTAMP(3), "addedById" TEXT,
  CONSTRAINT "ChatMember_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "ChatMember_channelId_userId_key" ON "ChatMember"("channelId", "userId");
CREATE INDEX "ChatMember_tenantId_userId_idx" ON "ChatMember"("tenantId", "userId");
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ChatMessage" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "channelId" TEXT NOT NULL, "userId" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'text',
  "body" TEXT, "mentionIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "replyToId" TEXT, "fileKey" TEXT, "fileName" TEXT, "fileMime" TEXT, "fileBytes" INTEGER NOT NULL DEFAULT 0,
  "meetingUrl" TEXT, "editedAt" TIMESTAMP(3), "removedAt" TIMESTAMP(3), "removedById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ChatMessage_tenantId_channelId_createdAt_idx" ON "ChatMessage"("tenantId", "channelId", "createdAt");
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "ChatChannel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ChatChannel', 'ChatMember', 'ChatMessage']) AS t;

-- Video meetings on tasks and booking links.
ALTER TABLE "Task" ADD COLUMN "meetingUrl" TEXT;
ALTER TABLE "BookingLink" ADD COLUMN "meetingProvider" TEXT NOT NULL DEFAULT 'none';
ALTER TABLE "Booking" ADD COLUMN "meetingUrl" TEXT;
