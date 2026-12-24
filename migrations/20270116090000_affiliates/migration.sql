-- 8.5 Affiliate links on top of partners.
ALTER TABLE "Partner" ADD COLUMN "refCode" TEXT, ADD COLUMN "customerId" TEXT, ADD COLUMN "payToEnc" TEXT;
CREATE UNIQUE INDEX "Partner_tenantId_refCode_key" ON "Partner"("tenantId", "refCode");
CREATE INDEX "Partner_tenantId_customerId_idx" ON "Partner"("tenantId", "customerId");

ALTER TABLE "PartnerCommission" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'deal', ADD COLUMN "sourceId" TEXT;
ALTER TABLE "EventRegistration" ADD COLUMN "partnerId" TEXT;

CREATE TABLE "AffiliateSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "selfJoin" BOOLEAN NOT NULL DEFAULT false,
    "review" BOOLEAN NOT NULL DEFAULT true,
    "commissionPct" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "commissionFlatPaise" INTEGER NOT NULL DEFAULT 0,
    "linkDays" INTEGER NOT NULL DEFAULT 30,
    "terms" TEXT,
    "allEvents" BOOLEAN NOT NULL DEFAULT true,
    "targets" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AffiliateSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AffiliateSetting_tenantId_key" ON "AffiliateSetting"("tenantId");

CREATE TABLE "AffiliateVisit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "page" TEXT NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "AffiliateVisit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AffiliateVisit_partnerId_day_page_key" ON "AffiliateVisit"("partnerId", "day", "page");
CREATE INDEX "AffiliateVisit_tenantId_partnerId_day_idx" ON "AffiliateVisit"("tenantId", "partnerId", "day");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AffiliateSetting', 'AffiliateVisit']) AS t;
