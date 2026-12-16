-- Slice 7.4: app marketplace.
ALTER TABLE "ApiKey" ADD COLUMN "appInstallId" TEXT;
ALTER TABLE "WebhookSubscription" ADD COLUMN "appInstallId" TEXT;

CREATE TABLE "MarketApp" (
  "id" TEXT NOT NULL, "key" TEXT NOT NULL, "name" TEXT NOT NULL, "tagline" TEXT NOT NULL, "description" TEXT NOT NULL,
  "publisher" TEXT NOT NULL, "website" TEXT, "category" TEXT NOT NULL, "color" TEXT NOT NULL DEFAULT '#5b3fd6',
  "ownerTenantId" TEXT, "visibility" TEXT NOT NULL DEFAULT 'private', "status" TEXT NOT NULL DEFAULT 'draft', "reviewNote" TEXT,
  "version" TEXT NOT NULL DEFAULT '1.0.0', "manifest" JSONB NOT NULL, "draftManifest" JSONB, "draftVersion" TEXT,
  "signingSecretEncrypted" TEXT NOT NULL, "installs" INTEGER NOT NULL DEFAULT 0, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "publishedAt" TIMESTAMP(3),
  CONSTRAINT "MarketApp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarketApp_key_key" ON "MarketApp"("key");
CREATE INDEX "MarketApp_visibility_status_idx" ON "MarketApp"("visibility", "status");
CREATE INDEX "MarketApp_ownerTenantId_idx" ON "MarketApp"("ownerTenantId");

CREATE TABLE "AppInstall" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "appId" TEXT NOT NULL, "version" TEXT NOT NULL,
  "scopes" TEXT[], "events" TEXT[], "workspaceId" TEXT, "settings" JSONB NOT NULL DEFAULT '{}', "secretsEncrypted" TEXT,
  "apiKeyId" TEXT, "webhookId" TEXT, "status" TEXT NOT NULL DEFAULT 'active', "installedById" TEXT NOT NULL,
  "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppInstall_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AppInstall_tenantId_appId_key" ON "AppInstall"("tenantId", "appId");
CREATE INDEX "AppInstall_appId_idx" ON "AppInstall"("appId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AppInstall']) AS t;
-- MarketApp is a platform catalogue read and written only through the platform role: row security with no policy
-- keeps the tenant role (ubos_app) from seeing or changing it at all.
ALTER TABLE "MarketApp" ENABLE ROW LEVEL SECURITY;
