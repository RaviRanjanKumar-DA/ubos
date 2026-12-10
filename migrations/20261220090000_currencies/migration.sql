-- Slice 6.5: multi-currency. Exchange rates (rupees per one unit, dated), currencies an organization uses, price
-- lists and quotes in a currency (quotes keep the rate they were made with and their rupee total for reports).
CREATE TABLE "ExchangeRate" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "rate" DOUBLE PRECISION NOT NULL,
  "effectiveOn" TIMESTAMP(3) NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'manual',
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ExchangeRate_tenantId_currency_effectiveOn_key" ON "ExchangeRate"("tenantId", "currency", "effectiveOn");

ALTER TABLE "OrganizationSetting" ADD COLUMN "currencies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "PriceList" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE "Quote" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR', ADD COLUMN "fxRate" DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN "totalInrPaise" INTEGER NOT NULL DEFAULT 0;
UPDATE "Quote" SET "totalInrPaise" = "totalPaise";
ALTER TABLE "Customer" ADD COLUMN "currency" TEXT;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ExchangeRate']) AS t;
