-- 8.8 Brand kit.
CREATE TABLE "BrandKit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT NOT NULL DEFAULT '',
    "about" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '#0f5c4a',
    "accent" TEXT NOT NULL DEFAULT '#e08a1e',
    "spec" JSONB,
    "logoKey" TEXT,
    "logoType" TEXT,
    "contact" JSONB NOT NULL,
    "cardStyle" TEXT NOT NULL DEFAULT 'clean',
    "letterStyle" TEXT NOT NULL DEFAULT 'line',
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BrandKit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BrandKit_tenantId_key" ON "BrandKit"("tenantId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['BrandKit']) AS t;
