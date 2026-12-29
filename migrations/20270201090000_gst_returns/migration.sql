-- CreateTable
CREATE TABLE "GstSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "quarterly" BOOLEAN NOT NULL DEFAULT false,
    "aboveFiveCrore" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GstSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GstReturn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "quarterly" BOOLEAN NOT NULL,
    "filedOn" TEXT NOT NULL,
    "arn" TEXT,
    "figures" JSONB NOT NULL,
    "filedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GstReturn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GstSetting_tenantId_gstin_key" ON "GstSetting"("tenantId", "gstin");

-- CreateIndex
CREATE UNIQUE INDEX "GstReturn_tenantId_gstin_kind_period_key" ON "GstReturn"("tenantId", "gstin", "kind", "period");


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['GstSetting', 'GstReturn']) AS t;

-- A service of its own on the licence (8.19). Whoever has invoices today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.gst' FROM "PlanFeature" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.gst', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
