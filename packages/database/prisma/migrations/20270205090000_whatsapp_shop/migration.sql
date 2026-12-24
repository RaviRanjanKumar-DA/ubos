-- CreateTable
CREATE TABLE "WhatsAppShop" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "catalogId" TEXT,
    "payConfig" TEXT,
    "goods" TEXT NOT NULL DEFAULT 'india',
    "autoReply" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppShop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "unknownLines" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "totalPaise" INTEGER NOT NULL,
    "askedPaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "salesOrderId" TEXT,
    "invoiceId" TEXT,
    "handledById" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsAppOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsAppPayment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "configName" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "gatewayRef" TEXT,
    "problem" TEXT,
    "nextCheckAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppShop_tenantId_key" ON "WhatsAppShop"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppOrder_messageId_key" ON "WhatsAppOrder"("messageId");

-- CreateIndex
CREATE INDEX "WhatsAppOrder_tenantId_conversationId_idx" ON "WhatsAppOrder"("tenantId", "conversationId");

-- CreateIndex
CREATE INDEX "WhatsAppOrder_tenantId_status_createdAt_idx" ON "WhatsAppOrder"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "WhatsAppPayment_tenantId_invoiceId_idx" ON "WhatsAppPayment"("tenantId", "invoiceId");

-- CreateIndex
CREATE INDEX "WhatsAppPayment_tenantId_conversationId_idx" ON "WhatsAppPayment"("tenantId", "conversationId");

-- CreateIndex
CREATE INDEX "WhatsAppPayment_tenantId_nextCheckAt_idx" ON "WhatsAppPayment"("tenantId", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppPayment_tenantId_referenceId_key" ON "WhatsAppPayment"("tenantId", "referenceId");


-- One open request per bill, so a customer is never asked twice for the same money.
CREATE UNIQUE INDEX "WhatsAppPayment_one_open" ON "WhatsAppPayment"("invoiceId") WHERE "status" = 'pending';

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['WhatsAppShop','WhatsAppOrder','WhatsAppPayment']) AS t;

-- A service of its own on the licence. Whoever has the WhatsApp inbox today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.whatsapp_shop' FROM "PlanFeature" WHERE "featureKey" = 'module.whatsapp'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.whatsapp_shop', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.whatsapp'
ON CONFLICT DO NOTHING;
