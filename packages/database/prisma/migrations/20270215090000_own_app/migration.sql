-- The business's own app (8.35): name and icon, phones to notify, messages from the team. Adds only.
-- AlterTable
ALTER TABLE "PortalSetting" ADD COLUMN     "appEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "appIconKey" TEXT,
ADD COLUMN     "appIconSmallKey" TEXT,
ADD COLUMN     "appName" TEXT;

-- AlterTable
ALTER TABLE "PortalSession" ADD COLUMN     "appSeenAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PortalDevice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "endpointEnc" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "pushedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shownAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "PortalMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformWebPush" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "publicKey" TEXT NOT NULL,
    "privateEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformWebPush_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalDevice_sessionId_key" ON "PortalDevice"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalDevice_secretHash_key" ON "PortalDevice"("secretHash");

-- CreateIndex
CREATE INDEX "PortalDevice_tenantId_endpointHash_idx" ON "PortalDevice"("tenantId", "endpointHash");

-- CreateIndex
CREATE INDEX "PortalMessage_tenantId_createdAt_idx" ON "PortalMessage"("tenantId", "createdAt");


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['PortalDevice', 'PortalMessage']) AS t;
-- Owner only: the customer side can never read or write it.
ALTER TABLE "PlatformWebPush" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformWebPush" FROM ubos_app;

-- A service of its own on the licence. Whoever has the customer portal (Leads & Sales) gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.ownapp' FROM "PlanFeature" WHERE "featureKey" = 'module.crm'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.ownapp', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.crm'
ON CONFLICT DO NOTHING;
