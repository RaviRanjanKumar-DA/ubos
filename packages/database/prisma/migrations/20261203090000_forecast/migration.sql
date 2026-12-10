-- Slice 5.13: forecasting. Expected close date and forecast category on leads; daily forecast snapshots.
ALTER TABLE "Lead" ADD COLUMN "expectedCloseAt" TIMESTAMP(3), ADD COLUMN "forecastCategory" TEXT;
CREATE INDEX "Lead_tenantId_expectedCloseAt_idx" ON "Lead"("tenantId", "expectedCloseAt");
CREATE TABLE "ForecastSnapshot" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "periodKey" TEXT NOT NULL, "day" TEXT NOT NULL, "ownerId" TEXT NOT NULL,
  "wonPaise" BIGINT NOT NULL DEFAULT 0, "commitPaise" BIGINT NOT NULL DEFAULT 0, "bestPaise" BIGINT NOT NULL DEFAULT 0, "pipelinePaise" BIGINT NOT NULL DEFAULT 0, "weightedPaise" BIGINT NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ForecastSnapshot_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "ForecastSnapshot_tenantId_periodKey_day_ownerId_key" ON "ForecastSnapshot"("tenantId", "periodKey", "day", "ownerId");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ForecastSnapshot']) AS t;
