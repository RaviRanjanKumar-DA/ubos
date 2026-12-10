-- Slice 5.6: email campaigns (builder, sending, tracking) and landing pages.
CREATE TABLE "EmailCampaign" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "name" TEXT NOT NULL, "subject" TEXT NOT NULL, "preheader" TEXT,
  "blocks" JSONB NOT NULL DEFAULT '[]', "brandColor" TEXT NOT NULL DEFAULT '#5b3fd6', "listId" TEXT, "sendMode" TEXT NOT NULL DEFAULT 'now', "scheduledAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'draft', "startedAt" TIMESTAMP(3), "finishedAt" TIMESTAMP(3), "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "EmailCampaign_pkey" PRIMARY KEY ("id"));
CREATE INDEX "EmailCampaign_tenantId_workspaceId_status_idx" ON "EmailCampaign"("tenantId", "workspaceId", "status");
CREATE TABLE "EmailRecipient" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "campaignId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "email" TEXT NOT NULL,
  "token" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'queued', "sendAt" TIMESTAMP(3) NOT NULL, "sentAt" TIMESTAMP(3), "openedAt" TIMESTAMP(3), "openCount" INTEGER NOT NULL DEFAULT 0,
  "clickedAt" TIMESTAMP(3), "clickCount" INTEGER NOT NULL DEFAULT 0, "unsubscribedAt" TIMESTAMP(3), "error" TEXT, CONSTRAINT "EmailRecipient_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "EmailRecipient_token_key" ON "EmailRecipient"("token");
CREATE INDEX "EmailRecipient_tenantId_campaignId_status_idx" ON "EmailRecipient"("tenantId", "campaignId", "status");
CREATE INDEX "EmailRecipient_campaignId_sendAt_idx" ON "EmailRecipient"("campaignId", "sendAt");
CREATE INDEX "EmailRecipient_tenantId_email_idx" ON "EmailRecipient"("tenantId", "email");
ALTER TABLE "EmailRecipient" ADD CONSTRAINT "EmailRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "EmailCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "EmailLinkClick" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "campaignId" TEXT NOT NULL, "recipientId" TEXT NOT NULL, "url" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "EmailLinkClick_pkey" PRIMARY KEY ("id"));
CREATE INDEX "EmailLinkClick_tenantId_campaignId_idx" ON "EmailLinkClick"("tenantId", "campaignId");
CREATE TABLE "LandingPage" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL, "blocks" JSONB NOT NULL DEFAULT '[]',
  "brandColor" TEXT NOT NULL DEFAULT '#5b3fd6', "seoTitle" TEXT, "seoDescription" TEXT, "customDomain" TEXT, "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "views" INTEGER NOT NULL DEFAULT 0, "submissions" INTEGER NOT NULL DEFAULT 0, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "LandingPage_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "LandingPage_tenantId_slug_key" ON "LandingPage"("tenantId", "slug");
CREATE INDEX "LandingPage_tenantId_workspaceId_idx" ON "LandingPage"("tenantId", "workspaceId");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['EmailCampaign', 'EmailRecipient', 'EmailLinkClick', 'LandingPage']) AS t;
