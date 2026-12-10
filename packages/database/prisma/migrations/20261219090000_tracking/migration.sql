-- Slice 6.4: website visitor tracking (pages seen before and after an enquiry) and company enrichment of customers
-- from their email domain and GSTIN.
CREATE TABLE "TrackingSite" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "domains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "publicKey" TEXT NOT NULL,
  "workspaceId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "TrackingSite_publicKey_key" ON "TrackingSite"("publicKey");
CREATE INDEX "TrackingSite_tenantId_idx" ON "TrackingSite"("tenantId");

CREATE TABLE "Visitor" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "siteId" TEXT NOT NULL,
  "vid" TEXT NOT NULL,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "visits" INTEGER NOT NULL DEFAULT 1,
  "pageviews" INTEGER NOT NULL DEFAULT 0,
  "firstReferrer" TEXT,
  "firstLanding" TEXT,
  "attribution" JSONB NOT NULL DEFAULT '{}',
  "device" TEXT,
  "leadId" TEXT,
  "customerId" TEXT,
  "identifiedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "Visitor_tenantId_vid_key" ON "Visitor"("tenantId", "vid");
CREATE INDEX "Visitor_tenantId_siteId_lastSeenAt_idx" ON "Visitor"("tenantId", "siteId", "lastSeenAt");
CREATE INDEX "Visitor_tenantId_leadId_idx" ON "Visitor"("tenantId", "leadId");
CREATE INDEX "Visitor_tenantId_customerId_idx" ON "Visitor"("tenantId", "customerId");

CREATE TABLE "PageView" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "siteId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "title" TEXT,
  "referrer" TEXT,
  "visitNo" INTEGER NOT NULL DEFAULT 1,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PageView_tenantId_visitorId_at_idx" ON "PageView"("tenantId", "visitorId", "at");
CREATE INDEX "PageView_tenantId_siteId_at_idx" ON "PageView"("tenantId", "siteId", "at");

ALTER TABLE "Customer" ADD COLUMN "company" TEXT, ADD COLUMN "companyDomain" TEXT, ADD COLUMN "gstLegalName" TEXT,
  ADD COLUMN "gstTradeName" TEXT, ADD COLUMN "gstStatus" TEXT, ADD COLUMN "enrichedAt" TIMESTAMP(3);

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['TrackingSite', 'Visitor', 'PageView']) AS t;
