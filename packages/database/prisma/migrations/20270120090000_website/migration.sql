-- CreateTable
CREATE TABLE "Website" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#0f5c4a',
    "language" TEXT NOT NULL DEFAULT 'en',
    "info" JSONB NOT NULL DEFAULT '{}',
    "trackingId" TEXT,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsitePage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "inMenu" BOOLEAN NOT NULL DEFAULT true,
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "seoTitle" TEXT NOT NULL DEFAULT '',
    "seoDescription" TEXT NOT NULL DEFAULT '',
    "blocks" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsitePage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebsiteImage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebsiteImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteDomain" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'dns',
    "verifiedAt" TIMESTAMP(3),
    "liveAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "problem" TEXT,
    "hostRemovedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SiteDomain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Website_tenantId_workspaceId_key" ON "Website"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "Website_tenantId_slug_key" ON "Website"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "WebsitePage_tenantId_websiteId_idx" ON "WebsitePage"("tenantId", "websiteId");

-- CreateIndex
CREATE UNIQUE INDEX "WebsitePage_websiteId_slug_key" ON "WebsitePage"("websiteId", "slug");

-- CreateIndex
CREATE INDEX "WebsiteImage_tenantId_websiteId_idx" ON "WebsiteImage"("tenantId", "websiteId");

-- CreateIndex
CREATE INDEX "SiteDomain_tenantId_kind_targetId_idx" ON "SiteDomain"("tenantId", "kind", "targetId");

-- CreateIndex
CREATE INDEX "SiteDomain_host_idx" ON "SiteDomain"("host");

-- CreateIndex
CREATE INDEX "SiteDomain_status_checkedAt_idx" ON "SiteDomain"("status", "checkedAt");


-- One organization at a time can hold a domain name.
CREATE UNIQUE INDEX "SiteDomain_host_holder_key" ON "SiteDomain"("host") WHERE "status" IN ('waiting', 'live');

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Website', 'WebsitePage', 'WebsiteImage', 'SiteDomain']) AS t;
