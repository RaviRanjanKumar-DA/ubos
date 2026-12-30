-- AlterTable
ALTER TABLE "Package" ADD COLUMN     "inStore" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "madeIn" TEXT,
ADD COLUMN     "variantGroup" TEXT,
ADD COLUMN     "variantName" TEXT;

-- CreateTable
CREATE TABLE "Store" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "intro" TEXT,
    "color" TEXT NOT NULL DEFAULT '#0f5c4a',
    "language" TEXT NOT NULL DEFAULT 'en',
    "isOpen" BOOLEAN NOT NULL DEFAULT false,
    "pricesWithGst" BOOLEAN NOT NULL DEFAULT false,
    "locationId" TEXT,
    "takesOnline" BOOLEAN NOT NULL DEFAULT true,
    "takesCod" BOOLEAN NOT NULL DEFAULT false,
    "codFeePaise" INTEGER NOT NULL DEFAULT 0,
    "codMaxPaise" INTEGER,
    "ships" BOOLEAN NOT NULL DEFAULT true,
    "shipPaise" INTEGER NOT NULL DEFAULT 0,
    "freeFromPaise" INTEGER,
    "minOrderPaise" INTEGER NOT NULL DEFAULT 0,
    "areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sendDays" INTEGER NOT NULL DEFAULT 3,
    "pickup" BOOLEAN NOT NULL DEFAULT false,
    "pickupText" TEXT,
    "returnDays" INTEGER NOT NULL DEFAULT 7,
    "returnText" TEXT,
    "careName" TEXT,
    "careMobile" TEXT,
    "careEmail" TEXT,
    "whatsapp" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductPhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "salesOrderId" TEXT,
    "invoiceId" TEXT,
    "customerId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "partnerId" TEXT,
    "couponId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "way" TEXT NOT NULL DEFAULT 'ship',
    "pay" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "pincode" TEXT,
    "stateCode" TEXT NOT NULL,
    "gstin" TEXT,
    "note" TEXT,
    "lines" JSONB NOT NULL,
    "goodsPaise" INTEGER NOT NULL,
    "offPaise" INTEGER NOT NULL DEFAULT 0,
    "shipPaise" INTEGER NOT NULL DEFAULT 0,
    "codPaise" INTEGER NOT NULL DEFAULT 0,
    "totalPaise" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "payLinkId" TEXT,
    "payUrl" TEXT,
    "payExpiresAt" TIMESTAMP(3),
    "paidPaise" INTEGER NOT NULL DEFAULT 0,
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "refundPaise" INTEGER NOT NULL DEFAULT 0,
    "refundRef" TEXT,
    "problem" TEXT,
    "placedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" TEXT,
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreReturn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'asked',
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "items" JSONB NOT NULL,
    "reply" TEXT,
    "creditNoteId" TEXT,
    "creditPaise" INTEGER NOT NULL DEFAULT 0,
    "answeredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),

    CONSTRAINT "StoreReturn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Store_tenantId_workspaceId_key" ON "Store"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Store_tenantId_slug_key" ON "Store"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "ProductPhoto_tenantId_packageId_idx" ON "ProductPhoto"("tenantId", "packageId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreOrder_salesOrderId_key" ON "StoreOrder"("salesOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreOrder_invoiceId_key" ON "StoreOrder"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreOrder_tokenHash_key" ON "StoreOrder"("tokenHash");

-- CreateIndex
CREATE INDEX "StoreOrder_tenantId_workspaceId_createdAt_idx" ON "StoreOrder"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "StoreOrder_tenantId_storeId_status_idx" ON "StoreOrder"("tenantId", "storeId", "status");

-- CreateIndex
CREATE INDEX "StoreOrder_tenantId_customerId_idx" ON "StoreOrder"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "StoreOrder_tenantId_couponId_status_idx" ON "StoreOrder"("tenantId", "couponId", "status");

-- CreateIndex
CREATE INDEX "StoreOrder_tenantId_payLinkId_idx" ON "StoreOrder"("tenantId", "payLinkId");

-- CreateIndex
CREATE INDEX "StoreReturn_tenantId_orderId_idx" ON "StoreReturn"("tenantId", "orderId");

-- CreateIndex
CREATE INDEX "StoreReturn_tenantId_status_idx" ON "StoreReturn"("tenantId", "status");

-- AddForeignKey
ALTER TABLE "ProductPhoto" ADD CONSTRAINT "ProductPhoto_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreOrder" ADD CONSTRAINT "StoreOrder_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreOrder" ADD CONSTRAINT "StoreOrder_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreOrder" ADD CONSTRAINT "StoreOrder_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreOrder" ADD CONSTRAINT "StoreOrder_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreOrder" ADD CONSTRAINT "StoreOrder_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreReturn" ADD CONSTRAINT "StoreReturn_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "StoreOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Store','ProductPhoto','StoreOrder','StoreReturn']) AS t;

-- A service of its own on the licence. Whoever has sales orders today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.store' FROM "PlanFeature" WHERE "featureKey" = 'svc.orders'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.store', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.orders'
ON CONFLICT DO NOTHING;
