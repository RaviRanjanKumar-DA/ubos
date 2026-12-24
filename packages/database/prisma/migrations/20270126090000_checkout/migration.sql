-- CreateTable
CREATE TABLE "CheckoutPage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "pricePaise" INTEGER NOT NULL,
    "wasPaise" INTEGER,
    "takesCoupons" BOOLEAN NOT NULL DEFAULT true,
    "parts" INTEGER,
    "gapDays" INTEGER NOT NULL DEFAULT 30,
    "holdAccess" BOOLEAN NOT NULL DEFAULT true,
    "graceDays" INTEGER NOT NULL DEFAULT 3,
    "offerPackageId" TEXT,
    "offerPaise" INTEGER,
    "offerText" TEXT,
    "isOpen" BOOLEAN NOT NULL DEFAULT false,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CheckoutPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'percent',
    "value" INTEGER NOT NULL,
    "maxOffPaise" INTEGER,
    "minOrderPaise" INTEGER NOT NULL DEFAULT 0,
    "packageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "maxUses" INTEGER,
    "perCustomer" INTEGER DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "couponId" TEXT,
    "customerId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "partnerId" TEXT,
    "name" TEXT NOT NULL,
    "mobile" TEXT,
    "email" TEXT,
    "stateCode" TEXT NOT NULL,
    "gstin" TEXT,
    "address" TEXT,
    "items" JSONB NOT NULL,
    "offPaise" INTEGER NOT NULL DEFAULT 0,
    "totalPaise" INTEGER NOT NULL,
    "parts" INTEGER NOT NULL DEFAULT 1,
    "gapDays" INTEGER NOT NULL DEFAULT 30,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "tokenHash" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "payLinkId" TEXT,
    "payUrl" TEXT,
    "payExpiresAt" TIMESTAMP(3),
    "paidPaise" INTEGER NOT NULL DEFAULT 0,
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "settledAt" TIMESTAMP(3),
    "invoiceId" TEXT,
    "problem" TEXT,
    "accesses" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CheckoutPage_tenantId_workspaceId_idx" ON "CheckoutPage"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutPage_tenantId_slug_key" ON "CheckoutPage"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "Coupon_tenantId_workspaceId_code_idx" ON "Coupon"("tenantId", "workspaceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutOrder_tokenHash_key" ON "CheckoutOrder"("tokenHash");

-- CreateIndex
CREATE INDEX "CheckoutOrder_tenantId_workspaceId_createdAt_idx" ON "CheckoutOrder"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "CheckoutOrder_tenantId_pageId_status_idx" ON "CheckoutOrder"("tenantId", "pageId", "status");

-- CreateIndex
CREATE INDEX "CheckoutOrder_tenantId_couponId_status_idx" ON "CheckoutOrder"("tenantId", "couponId", "status");

-- CreateIndex
CREATE INDEX "CheckoutOrder_tenantId_customerId_idx" ON "CheckoutOrder"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "CheckoutOrder_tenantId_invoiceId_idx" ON "CheckoutOrder"("tenantId", "invoiceId");

-- CreateIndex
CREATE INDEX "CheckoutOrder_payLinkId_idx" ON "CheckoutOrder"("payLinkId");

-- AddForeignKey
ALTER TABLE "CheckoutPage" ADD CONSTRAINT "CheckoutPage_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutPage" ADD CONSTRAINT "CheckoutPage_offerPackageId_fkey" FOREIGN KEY ("offerPackageId") REFERENCES "Package"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutOrder" ADD CONSTRAINT "CheckoutOrder_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "CheckoutPage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutOrder" ADD CONSTRAINT "CheckoutOrder_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "Coupon"("id") ON DELETE SET NULL ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CheckoutPage', 'Coupon', 'CheckoutOrder']) AS t;
