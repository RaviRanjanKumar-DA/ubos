-- 8.32: the shop counter: counters, shifts, sales with split payments, returns; barcode and HSN on products.
-- AlterTable
ALTER TABLE "Package" ADD COLUMN     "barcode" TEXT,
ADD COLUMN     "hsnSac" TEXT;

-- CreateTable
CREATE TABLE "PosCounter" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "locationId" TEXT,
    "paper" TEXT NOT NULL DEFAULT '80',
    "pricesWithGst" BOOLEAN NOT NULL DEFAULT false,
    "upiVpa" TEXT,
    "footer" TEXT,
    "maxDiscountPct" INTEGER NOT NULL DEFAULT 10,
    "allowCredit" BOOLEAN NOT NULL DEFAULT false,
    "sellShort" BOOLEAN NOT NULL DEFAULT false,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PosCounter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosShift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "counterId" TEXT NOT NULL,
    "deviceKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "openedById" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "openingPaise" INTEGER NOT NULL DEFAULT 0,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "countedPaise" INTEGER,
    "expectedPaise" INTEGER,
    "note" TEXT,

    CONSTRAINT "PosShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosCashMove" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosSale" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "counterId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "soldAt" TIMESTAMP(3) NOT NULL,
    "offline" BOOLEAN NOT NULL DEFAULT false,
    "billOffPaise" INTEGER NOT NULL DEFAULT 0,
    "cashPaise" INTEGER NOT NULL DEFAULT 0,
    "upiPaise" INTEGER NOT NULL DEFAULT 0,
    "cardPaise" INTEGER NOT NULL DEFAULT 0,
    "bankPaise" INTEGER NOT NULL DEFAULT 0,
    "givenPaise" INTEGER NOT NULL DEFAULT 0,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "flagNote" TEXT,
    "checkedById" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosSale_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosSaleItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "invoiceItemId" TEXT NOT NULL,
    "packageId" TEXT,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "returnedQty" INTEGER NOT NULL DEFAULT 0,
    "unitPaise" INTEGER NOT NULL,
    "offPaise" INTEGER NOT NULL DEFAULT 0,
    "stockQty" INTEGER NOT NULL DEFAULT 0,
    "serials" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "PosSaleItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReturn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "refundPaise" INTEGER NOT NULL DEFAULT 0,
    "refundMode" TEXT,
    "items" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosReturn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosCounter_tenantId_workspaceId_idx" ON "PosCounter"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "PosCounter_tenantId_code_key" ON "PosCounter"("tenantId", "code");

-- CreateIndex
CREATE INDEX "PosShift_tenantId_workspaceId_openedAt_idx" ON "PosShift"("tenantId", "workspaceId", "openedAt");

-- CreateIndex
CREATE INDEX "PosShift_tenantId_counterId_status_idx" ON "PosShift"("tenantId", "counterId", "status");

-- CreateIndex
CREATE INDEX "PosCashMove_tenantId_shiftId_idx" ON "PosCashMove"("tenantId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "PosSale_invoiceId_key" ON "PosSale"("invoiceId");

-- CreateIndex
CREATE INDEX "PosSale_tenantId_workspaceId_soldAt_idx" ON "PosSale"("tenantId", "workspaceId", "soldAt");

-- CreateIndex
CREATE INDEX "PosSale_tenantId_shiftId_idx" ON "PosSale"("tenantId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "PosSale_tenantId_clientId_key" ON "PosSale"("tenantId", "clientId");

-- CreateIndex
CREATE INDEX "PosSaleItem_tenantId_saleId_idx" ON "PosSaleItem"("tenantId", "saleId");

-- CreateIndex
CREATE INDEX "PosSaleItem_tenantId_packageId_idx" ON "PosSaleItem"("tenantId", "packageId");

-- CreateIndex
CREATE UNIQUE INDEX "PosReturn_creditNoteId_key" ON "PosReturn"("creditNoteId");

-- CreateIndex
CREATE INDEX "PosReturn_tenantId_saleId_idx" ON "PosReturn"("tenantId", "saleId");

-- CreateIndex
CREATE INDEX "PosReturn_tenantId_shiftId_idx" ON "PosReturn"("tenantId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "Package_tenantId_workspaceId_barcode_key" ON "Package"("tenantId", "workspaceId", "barcode");

-- AddForeignKey
ALTER TABLE "PosShift" ADD CONSTRAINT "PosShift_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "PosCounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMove" ADD CONSTRAINT "PosCashMove_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "PosCounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSale" ADD CONSTRAINT "PosSale_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleItem" ADD CONSTRAINT "PosSaleItem_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One open shift per counter, whatever happens at the same moment.
CREATE UNIQUE INDEX "PosShift_one_open" ON "PosShift"("tenantId", "counterId") WHERE "status" = 'open';

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['PosCounter','PosShift','PosCashMove','PosSale','PosSaleItem','PosReturn']) AS t;

-- A service of its own on the licence. Whoever has invoices today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.pos' FROM "PlanFeature" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.pos', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
