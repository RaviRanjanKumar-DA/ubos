-- AlterTable
ALTER TABLE "GstSetting" ADD COLUMN     "eInvoice" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN     "eInvoiceFrom" TEXT;

-- CreateTable
CREATE TABLE "GstAddress" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gstin" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "pincode" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GstAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "docType" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "irn" TEXT,
    "ackNo" TEXT,
    "ackAt" TEXT,
    "signedQr" TEXT,
    "cancelReason" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EwayBill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ready',
    "details" JSONB NOT NULL,
    "number" TEXT,
    "madeOn" TEXT,
    "validTo" TEXT,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EwayBill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GstAddress_tenantId_gstin_key" ON "GstAddress"("tenantId", "gstin");

-- CreateIndex
CREATE INDEX "EInvoice_tenantId_invoiceId_idx" ON "EInvoice"("tenantId", "invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "EInvoice_tenantId_docType_docId_key" ON "EInvoice"("tenantId", "docType", "docId");

-- CreateIndex
CREATE UNIQUE INDEX "EInvoice_tenantId_irn_key" ON "EInvoice"("tenantId", "irn");

-- CreateIndex
CREATE INDEX "EwayBill_tenantId_invoiceId_idx" ON "EwayBill"("tenantId", "invoiceId");

-- CreateIndex
CREATE INDEX "EwayBill_tenantId_status_validTo_idx" ON "EwayBill"("tenantId", "status", "validTo");

-- CreateIndex
CREATE UNIQUE INDEX "EwayBill_tenantId_number_key" ON "EwayBill"("tenantId", "number");

-- AddForeignKey
ALTER TABLE "EInvoice" ADD CONSTRAINT "EInvoice_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EwayBill" ADD CONSTRAINT "EwayBill_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One set of papers per invoice at a time.
CREATE UNIQUE INDEX "EwayBill_open_once" ON "EwayBill" ("tenantId", "invoiceId") WHERE "status" <> 'cancelled';

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['GstAddress', 'EInvoice', 'EwayBill']) AS t;

-- A service of its own on the licence (8.19). Whoever has invoices today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.einvoice' FROM "PlanFeature" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.einvoice', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.invoices'
ON CONFLICT DO NOTHING;
