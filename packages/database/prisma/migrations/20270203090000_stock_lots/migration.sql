-- AlterTable
ALTER TABLE "Package" ADD COLUMN     "expiryWarnDays" INTEGER,
ADD COLUMN     "lotKind" TEXT NOT NULL DEFAULT 'none';

-- CreateTable
CREATE TABLE "StockLot" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "mfgOn" TEXT,
    "expiresOn" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockLotLevel" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StockLotLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockLotMove" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "orderId" TEXT,
    "dispatchId" TEXT,
    "sourceId" TEXT,
    "note" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockLotMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockLot_tenantId_workspaceId_expiresOn_idx" ON "StockLot"("tenantId", "workspaceId", "expiresOn");

-- CreateIndex
CREATE INDEX "StockLot_tenantId_code_idx" ON "StockLot"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "StockLot_tenantId_packageId_code_key" ON "StockLot"("tenantId", "packageId", "code");

-- CreateIndex
CREATE INDEX "StockLotLevel_tenantId_packageId_locationId_idx" ON "StockLotLevel"("tenantId", "packageId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "StockLotLevel_tenantId_lotId_locationId_key" ON "StockLotLevel"("tenantId", "lotId", "locationId");

-- CreateIndex
CREATE INDEX "StockLotMove_tenantId_lotId_createdAt_idx" ON "StockLotMove"("tenantId", "lotId", "createdAt");

-- CreateIndex
CREATE INDEX "StockLotMove_tenantId_dispatchId_idx" ON "StockLotMove"("tenantId", "dispatchId");

-- CreateIndex
CREATE INDEX "StockLotMove_tenantId_sourceId_idx" ON "StockLotMove"("tenantId", "sourceId");

-- AddForeignKey
ALTER TABLE "StockLotLevel" ADD CONSTRAINT "StockLotLevel_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "StockLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockLotMove" ADD CONSTRAINT "StockLotMove_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "StockLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "StockLotLevel" ADD CONSTRAINT "StockLotLevel_not_negative" CHECK ("qty" >= 0);
ALTER TABLE "Package" ADD CONSTRAINT "Package_lot_kind" CHECK ("lotKind" IN ('none', 'batch', 'serial'));

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['StockLot', 'StockLotLevel', 'StockLotMove']) AS t;

-- A service of its own on the licence (8.19). Whoever has inventory today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.lots' FROM "PlanFeature" WHERE "featureKey" = 'module.inventory'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.lots', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.inventory'
ON CONFLICT DO NOTHING;
