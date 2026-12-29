-- 8.20: suppliers, purchase orders, purchase bills, goods sent back and what is owed to whom. New tables only.
-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "gstin" TEXT,
    "stateCode" TEXT,
    "address" TEXT,
    "payDays" INTEGER,
    "msme" TEXT NOT NULL DEFAULT 'no',
    "udyam" TEXT,
    "upiId" TEXT,
    "accountEnc" TEXT,
    "accountLast4" TEXT,
    "ifsc" TEXT,
    "note" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "orderedOn" TEXT NOT NULL,
    "expectedOn" TEXT,
    "subtotalPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "roundOffPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "note" TEXT,
    "sentAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "packageId" TEXT,
    "description" TEXT NOT NULL,
    "hsnSac" TEXT,
    "qty" INTEGER NOT NULL,
    "unitPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL DEFAULT 0,
    "gstBp" INTEGER NOT NULL DEFAULT 0,
    "receivedQty" INTEGER NOT NULL DEFAULT 0,
    "billedQty" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseBill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "orderId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'bill',
    "number" TEXT NOT NULL,
    "fy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "billedOn" TEXT NOT NULL,
    "dueOn" TEXT,
    "payBy" TEXT,
    "supplierGstin" TEXT,
    "reverseCharge" BOOLEAN NOT NULL DEFAULT false,
    "gstClaimable" BOOLEAN NOT NULL DEFAULT false,
    "subtotalPaise" INTEGER NOT NULL DEFAULT 0,
    "discountPaise" INTEGER NOT NULL DEFAULT 0,
    "taxablePaise" INTEGER NOT NULL DEFAULT 0,
    "cgstPaise" INTEGER NOT NULL DEFAULT 0,
    "sgstPaise" INTEGER NOT NULL DEFAULT 0,
    "igstPaise" INTEGER NOT NULL DEFAULT 0,
    "roundOffPaise" INTEGER NOT NULL DEFAULT 0,
    "totalPaise" INTEGER NOT NULL,
    "returnedPaise" INTEGER NOT NULL DEFAULT 0,
    "paidPaise" INTEGER NOT NULL DEFAULT 0,
    "duePaise" INTEGER NOT NULL GENERATED ALWAYS AS ("totalPaise" - "returnedPaise" - "paidPaise") STORED,
    "locationId" TEXT,
    "note" TEXT,
    "fileKey" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseBill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseBillItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "packageId" TEXT,
    "orderItemId" TEXT,
    "description" TEXT NOT NULL,
    "hsnSac" TEXT,
    "qty" INTEGER NOT NULL,
    "unitPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL DEFAULT 0,
    "gstBp" INTEGER NOT NULL DEFAULT 0,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "arrivedQty" INTEGER NOT NULL DEFAULT 0,
    "stockedQty" INTEGER NOT NULL DEFAULT 0,
    "returnedQty" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PurchaseBillItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseReturn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "returnedOn" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "roundOffPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "billId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'paid',
    "amountPaise" INTEGER NOT NULL,
    "tdsPaise" INTEGER NOT NULL DEFAULT 0,
    "mode" TEXT NOT NULL,
    "reference" TEXT,
    "paidOn" TEXT NOT NULL,
    "note" TEXT,
    "isVoided" BOOLEAN NOT NULL DEFAULT false,
    "voidReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Supplier_tenantId_name_idx" ON "Supplier"("tenantId", "name");

-- CreateIndex
CREATE INDEX "PurchaseOrder_tenantId_workspaceId_status_idx" ON "PurchaseOrder"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "PurchaseOrder_tenantId_supplierId_idx" ON "PurchaseOrder"("tenantId", "supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_tenantId_number_key" ON "PurchaseOrder"("tenantId", "number");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_tenantId_orderId_idx" ON "PurchaseOrderItem"("tenantId", "orderId");

-- CreateIndex
CREATE INDEX "PurchaseBill_tenantId_workspaceId_status_billedOn_idx" ON "PurchaseBill"("tenantId", "workspaceId", "status", "billedOn");

-- CreateIndex
CREATE INDEX "PurchaseBill_tenantId_supplierId_idx" ON "PurchaseBill"("tenantId", "supplierId");

-- CreateIndex
CREATE INDEX "PurchaseBill_tenantId_orderId_idx" ON "PurchaseBill"("tenantId", "orderId");

-- CreateIndex
CREATE INDEX "PurchaseBillItem_tenantId_billId_idx" ON "PurchaseBillItem"("tenantId", "billId");

-- CreateIndex
CREATE INDEX "PurchaseBillItem_tenantId_packageId_idx" ON "PurchaseBillItem"("tenantId", "packageId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_tenantId_billId_idx" ON "PurchaseReturn"("tenantId", "billId");

-- CreateIndex
CREATE INDEX "PurchaseReturn_tenantId_workspaceId_returnedOn_idx" ON "PurchaseReturn"("tenantId", "workspaceId", "returnedOn");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseReturn_tenantId_number_key" ON "PurchaseReturn"("tenantId", "number");

-- CreateIndex
CREATE INDEX "SupplierPayment_tenantId_workspaceId_supplierId_idx" ON "SupplierPayment"("tenantId", "workspaceId", "supplierId");

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBill" ADD CONSTRAINT "PurchaseBill_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseBillItem" ADD CONSTRAINT "PurchaseBillItem_billId_fkey" FOREIGN KEY ("billId") REFERENCES "PurchaseBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseReturn" ADD CONSTRAINT "PurchaseReturn_billId_fkey" FOREIGN KEY ("billId") REFERENCES "PurchaseBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One supplier bill is entered once: the same number of the same supplier in the same financial year.
CREATE UNIQUE INDEX "PurchaseBill_once" ON "PurchaseBill" ("tenantId", "supplierId", "fy", lower("number")) WHERE "status" = 'open' AND "kind" = 'bill';
CREATE UNIQUE INDEX "PurchaseBill_opening_once" ON "PurchaseBill" ("tenantId", "workspaceId", "supplierId") WHERE "status" = 'open' AND "kind" = 'opening';

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Supplier', 'PurchaseOrder', 'PurchaseOrderItem', 'PurchaseBill', 'PurchaseBillItem', 'PurchaseReturn', 'SupplierPayment']) AS t;

-- A service of its own on the licence (8.19). Whoever has expenses today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.purchases' FROM "PlanFeature" WHERE "featureKey" = 'svc.expenses'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.purchases', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.expenses'
ON CONFLICT DO NOTHING;
