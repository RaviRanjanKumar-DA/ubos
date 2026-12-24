-- CreateTable
CREATE TABLE "VideoProtection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "watermark" BOOLEAN NOT NULL DEFAULT true,
    "oneScreen" BOOLEAN NOT NULL DEFAULT false,
    "ownOnly" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoProtection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoSeat" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "device" TEXT NOT NULL,
    "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoSeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VideoProtection_workspaceId_key" ON "VideoProtection"("workspaceId");

-- CreateIndex
CREATE INDEX "VideoProtection_tenantId_idx" ON "VideoProtection"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "VideoSeat_tenantId_customerId_key" ON "VideoSeat"("tenantId", "customerId");


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['VideoProtection', 'VideoSeat']) AS t;
