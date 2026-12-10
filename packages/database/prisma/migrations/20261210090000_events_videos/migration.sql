-- Slice 5.11: workshops and events (registration pages, paid tickets, QR check-in, reminders) and class videos.
CREATE TABLE "Event" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'workshop', "mode" TEXT NOT NULL DEFAULT 'online', "description" TEXT, "venue" TEXT, "joinUrl" TEXT,
  "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3), "closesAt" TIMESTAMP(3), "capacity" INTEGER, "pricePaise" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'draft', "brandColor" TEXT NOT NULL DEFAULT '#5b3fd6', "remindAttendees" BOOLEAN NOT NULL DEFAULT true,
  "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Event_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "Event_tenantId_slug_key" ON "Event"("tenantId", "slug");
CREATE INDEX "Event_tenantId_workspaceId_startsAt_idx" ON "Event"("tenantId", "workspaceId", "startsAt");
ALTER TABLE "Event" ADD CONSTRAINT "Event_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "EventRegistration" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "eventId" TEXT NOT NULL, "leadId" TEXT, "name" TEXT NOT NULL,
  "mobile" TEXT, "email" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "source" TEXT NOT NULL DEFAULT 'page', "amountPaise" INTEGER NOT NULL DEFAULT 0,
  "tokenHash" TEXT NOT NULL, "tokenEnc" TEXT NOT NULL, "payLinkId" TEXT, "payUrl" TEXT, "payExpiresAt" TIMESTAMP(3), "paidAt" TIMESTAMP(3),
  "paymentRef" TEXT, "paymentMode" TEXT, "checkedInAt" TIMESTAMP(3), "checkedInById" TEXT, "reminderStage" INTEGER NOT NULL DEFAULT 0,
  "cancelledAt" TIMESTAMP(3), "createdById" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "EventRegistration_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "EventRegistration_tokenHash_key" ON "EventRegistration"("tokenHash");
CREATE INDEX "EventRegistration_tenantId_eventId_idx" ON "EventRegistration"("tenantId", "eventId");
CREATE INDEX "EventRegistration_payLinkId_idx" ON "EventRegistration"("payLinkId");
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ClassVideo" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "packageId" TEXT NOT NULL, "eventId" TEXT,
  "title" TEXT NOT NULL, "description" TEXT, "source" TEXT NOT NULL, "url" TEXT, "fileKey" TEXT, "fileBytes" BIGINT NOT NULL DEFAULT 0,
  "fileTotal" BIGINT NOT NULL DEFAULT 0, "mimeType" TEXT, "uploadStatus" TEXT NOT NULL DEFAULT 'none', "durationSec" INTEGER,
  "position" INTEGER NOT NULL DEFAULT 0, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ClassVideo_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ClassVideo_tenantId_packageId_idx" ON "ClassVideo"("tenantId", "packageId");
ALTER TABLE "ClassVideo" ADD CONSTRAINT "ClassVideo_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "VideoView" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "videoId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
  "opens" INTEGER NOT NULL DEFAULT 0, "secondsWatched" INTEGER NOT NULL DEFAULT 0, "percent" INTEGER NOT NULL DEFAULT 0, "completedAt" TIMESTAMP(3),
  "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "VideoView_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "VideoView_videoId_customerId_key" ON "VideoView"("videoId", "customerId");
CREATE INDEX "VideoView_tenantId_customerId_idx" ON "VideoView"("tenantId", "customerId");
ALTER TABLE "VideoView" ADD CONSTRAINT "VideoView_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "ClassVideo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Event', 'EventRegistration', 'ClassVideo', 'VideoView']) AS t;
