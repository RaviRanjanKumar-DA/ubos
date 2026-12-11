-- CreateTable
CREATE TABLE "IncentivePlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "workspaceId" TEXT,
    "metric" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'whole',
    "slabs" JSONB NOT NULL,
    "capPaise" INTEGER,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IncentivePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncentiveMember" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncentiveMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncentiveRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdById" TEXT NOT NULL,
    "preparedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IncentiveRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncentiveStatement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "target" DOUBLE PRECISION NOT NULL,
    "achieved" DOUBLE PRECISION NOT NULL,
    "achievementPct" DOUBLE PRECISION,
    "slabIndex" INTEGER NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "capped" BOOLEAN NOT NULL DEFAULT false,
    "items" JSONB NOT NULL,
    "adjustmentId" TEXT,
    "payrollNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncentiveStatement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IncentivePlan_tenantId_isArchived_idx" ON "IncentivePlan"("tenantId", "isArchived");

-- CreateIndex
CREATE INDEX "IncentiveMember_tenantId_userId_idx" ON "IncentiveMember"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "IncentiveMember_planId_userId_key" ON "IncentiveMember"("planId", "userId");

-- CreateIndex
CREATE INDEX "IncentiveRun_tenantId_month_idx" ON "IncentiveRun"("tenantId", "month");

-- CreateIndex
CREATE INDEX "IncentiveStatement_tenantId_userId_idx" ON "IncentiveStatement"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "IncentiveStatement_runId_planId_userId_key" ON "IncentiveStatement"("runId", "planId", "userId");

-- AddForeignKey
ALTER TABLE "IncentiveMember" ADD CONSTRAINT "IncentiveMember_planId_fkey" FOREIGN KEY ("planId") REFERENCES "IncentivePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IncentiveStatement" ADD CONSTRAINT "IncentiveStatement_runId_fkey" FOREIGN KEY ("runId") REFERENCES "IncentiveRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['IncentivePlan','IncentiveMember','IncentiveRun','IncentiveStatement']) AS t;
