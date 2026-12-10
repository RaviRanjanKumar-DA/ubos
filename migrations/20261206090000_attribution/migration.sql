-- Slice 5.7: attribution (one touch per enquiry) and ad spend for source ROI.
CREATE TABLE "LeadTouch" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'created', "via" TEXT, "source" TEXT,
  "channel" TEXT NOT NULL, "utmSource" TEXT, "utmMedium" TEXT, "utmCampaign" TEXT, "utmTerm" TEXT, "utmContent" TEXT, "gclid" TEXT, "fbclid" TEXT, "referrer" TEXT, "landingPage" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "LeadTouch_pkey" PRIMARY KEY ("id"));
CREATE INDEX "LeadTouch_tenantId_leadId_at_idx" ON "LeadTouch"("tenantId", "leadId", "at");
CREATE INDEX "LeadTouch_tenantId_workspaceId_channel_at_idx" ON "LeadTouch"("tenantId", "workspaceId", "channel", "at");
CREATE TABLE "AdSpend" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "day" TEXT NOT NULL, "channel" TEXT NOT NULL, "campaign" TEXT, "amountPaise" INTEGER NOT NULL,
  "clicks" INTEGER, "impressions" INTEGER, "note" TEXT, "origin" TEXT NOT NULL DEFAULT 'manual', "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AdSpend_pkey" PRIMARY KEY ("id"));
CREATE INDEX "AdSpend_tenantId_workspaceId_day_idx" ON "AdSpend"("tenantId", "workspaceId", "day");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['LeadTouch', 'AdSpend']) AS t;
