-- Slice 7.1: A/B tests on email campaigns and landing pages, click heatmaps and scroll depth on landing pages.
ALTER TABLE "EmailCampaign" ADD COLUMN "abVariants" JSONB, ADD COLUMN "abTestPct" INTEGER NOT NULL DEFAULT 20, ADD COLUMN "abMetric" TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN "abWaitHours" INTEGER NOT NULL DEFAULT 4, ADD COLUMN "abStatus" TEXT, ADD COLUMN "abDecideAt" TIMESTAMP(3), ADD COLUMN "abWinner" TEXT,
  ADD COLUMN "abConfidence" DOUBLE PRECISION, ADD COLUMN "abDecidedBy" TEXT;
ALTER TABLE "EmailRecipient" ADD COLUMN "variant" TEXT;
CREATE INDEX "EmailRecipient_campaignId_variant_idx" ON "EmailRecipient"("campaignId", "variant");

ALTER TABLE "LandingPage" ADD COLUMN "abVariants" JSONB, ADD COLUMN "abWeightA" INTEGER NOT NULL DEFAULT 50, ADD COLUMN "abActive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "abStartedAt" TIMESTAMP(3), ADD COLUMN "abWinner" TEXT, ADD COLUMN "heatmapOn" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "LandingVariantStat" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "pageId" TEXT NOT NULL, "variant" TEXT NOT NULL,
  "views" INTEGER NOT NULL DEFAULT 0, "submissions" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "LandingVariantStat_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LandingVariantStat_pageId_variant_key" ON "LandingVariantStat"("pageId", "variant");
CREATE INDEX "LandingVariantStat_tenantId_pageId_idx" ON "LandingVariantStat"("tenantId", "pageId");

CREATE TABLE "LandingClick" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "pageId" TEXT NOT NULL, "variant" TEXT NOT NULL,
  "block" INTEGER NOT NULL, "rx" INTEGER NOT NULL, "ry" INTEGER NOT NULL, "mobile" BOOLEAN NOT NULL DEFAULT false,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LandingClick_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LandingClick_tenantId_pageId_at_idx" ON "LandingClick"("tenantId", "pageId", "at");

CREATE TABLE "LandingDepth" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "pageId" TEXT NOT NULL, "variant" TEXT NOT NULL,
  "mobile" BOOLEAN NOT NULL DEFAULT false, "block" INTEGER NOT NULL, "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "LandingDepth_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LandingDepth_pageId_variant_mobile_block_key" ON "LandingDepth"("pageId", "variant", "mobile", "block");
CREATE INDEX "LandingDepth_tenantId_pageId_idx" ON "LandingDepth"("tenantId", "pageId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['LandingVariantStat','LandingClick','LandingDepth']) AS t;
