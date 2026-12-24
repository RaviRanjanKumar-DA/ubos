-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "dispatchId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "statusText" TEXT,
    "to" JSONB NOT NULL,
    "box" JSONB NOT NULL,
    "valuePaise" INTEGER NOT NULL,
    "isCod" BOOLEAN NOT NULL DEFAULT false,
    "pickup" TEXT NOT NULL,
    "providerOrder" TEXT,
    "providerId" TEXT,
    "awb" TEXT,
    "courier" TEXT,
    "ratePaise" INTEGER,
    "pickupAsked" BOOLEAN NOT NULL DEFAULT false,
    "expectedOn" TEXT,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "busyUntil" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shipment_tenantId_workspaceId_status_idx" ON "Shipment"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "Shipment_tenantId_dispatchId_idx" ON "Shipment"("tenantId", "dispatchId");

-- CreateIndex
CREATE INDEX "Shipment_tenantId_nextCheckAt_idx" ON "Shipment"("tenantId", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_tenantId_reference_key" ON "Shipment"("tenantId", "reference");

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "Dispatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Two people cannot book the same goods twice.
CREATE UNIQUE INDEX "Shipment_one_live" ON "Shipment"("dispatchId") WHERE "status" <> 'cancelled';

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Shipment']) AS t;

-- A service of its own on the licence. Whoever has sales orders today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.courier' FROM "PlanFeature" WHERE "featureKey" = 'svc.orders'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.courier', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.orders'
ON CONFLICT DO NOTHING;
