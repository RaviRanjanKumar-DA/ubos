-- Slice 5.17: pricing rules and discount approval.
-- Volume / tier prices on a product (MRP) and on a price-list line; products to suggest with a product.
ALTER TABLE "Package" ADD COLUMN "priceTiers" JSONB NOT NULL DEFAULT '[]', ADD COLUMN "suggestIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "PriceListItem" ADD COLUMN "tiers" JSONB NOT NULL DEFAULT '[]';
-- Customer-group price lists.
ALTER TABLE "PriceList" ADD COLUMN "customerGroup" TEXT;
ALTER TABLE "Customer" ADD COLUMN "priceGroup" TEXT;
-- Discount limit per role (null = the business line's default).
ALTER TABLE "Role" ADD COLUMN "maxDiscountPct" INTEGER;
-- What the automatic rules gave, so the salesperson's own discount can be told apart.
ALTER TABLE "QuoteItem" ADD COLUMN "rulePricePaise" INTEGER, ADD COLUMN "ruleNote" TEXT;
ALTER TABLE "Quote" ADD COLUMN "ruleDiscountPaise" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "ownDiscountPct" DOUBLE PRECISION NOT NULL DEFAULT 0, ADD COLUMN "limitPct" INTEGER;

CREATE TABLE "Bundle" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "name" TEXT NOT NULL, "description" TEXT,
  "items" JSONB NOT NULL DEFAULT '[]', "discountPct" DOUBLE PRECISION NOT NULL, "validFrom" TIMESTAMP(3), "validTo" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Bundle_pkey" PRIMARY KEY ("id"));
CREATE INDEX "Bundle_tenantId_workspaceId_idx" ON "Bundle"("tenantId", "workspaceId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Bundle']) AS t;
