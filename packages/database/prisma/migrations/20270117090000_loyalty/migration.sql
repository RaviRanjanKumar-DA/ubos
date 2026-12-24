-- Loyalty points (8.6)
CREATE TABLE "LoyaltySetting" (
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "earnPer100" INTEGER NOT NULL DEFAULT 1,
    "valuePaise" INTEGER NOT NULL DEFAULT 100,
    "minRedeem" INTEGER NOT NULL DEFAULT 50,
    "maxPct" INTEGER NOT NULL DEFAULT 20,
    "expiryMonths" INTEGER,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltySetting_pkey" PRIMARY KEY ("tenantId")
);

CREATE TABLE "LoyaltyEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "left" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "valuePaise" INTEGER,
    "invoiceId" TEXT,
    "sourceId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LoyaltyEntry_tenantId_customerId_createdAt_idx" ON "LoyaltyEntry"("tenantId", "customerId", "createdAt");
CREATE INDEX "LoyaltyEntry_tenantId_sourceId_idx" ON "LoyaltyEntry"("tenantId", "sourceId");
CREATE INDEX "LoyaltyEntry_tenantId_invoiceId_idx" ON "LoyaltyEntry"("tenantId", "invoiceId");
ALTER TABLE "LoyaltyEntry" ADD CONSTRAINT "LoyaltyEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['LoyaltySetting','LoyaltyEntry']) AS t;
