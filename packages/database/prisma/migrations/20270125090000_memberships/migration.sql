-- CreateTable
CREATE TABLE "MembershipPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "pricePaise" INTEGER NOT NULL,
    "every" TEXT NOT NULL DEFAULT 'monthly',
    "cycles" INTEGER,
    "trialDays" INTEGER NOT NULL DEFAULT 0,
    "graceDays" INTEGER NOT NULL DEFAULT 3,
    "isOpen" BOOLEAN NOT NULL DEFAULT false,
    "providerPlanId" TEXT,
    "providerKeyId" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "pricePaise" INTEGER NOT NULL,
    "every" TEXT NOT NULL,
    "cycles" INTEGER,
    "trialDays" INTEGER NOT NULL DEFAULT 0,
    "graceDays" INTEGER NOT NULL DEFAULT 3,
    "status" TEXT NOT NULL DEFAULT 'new',
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "providerId" TEXT,
    "url" TEXT,
    "source" TEXT NOT NULL DEFAULT 'staff',
    "consentAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "paidUntil" TIMESTAMP(3),
    "nextChargeAt" TIMESTAMP(3),
    "paidCount" INTEGER NOT NULL DEFAULT 0,
    "failedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    "endReason" TEXT,
    "accessId" TEXT,
    "lastEventAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MembershipCharge" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "invoiceId" TEXT,
    "problem" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MembershipCharge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MembershipPlan_tenantId_workspaceId_idx" ON "MembershipPlan"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipPlan_tenantId_slug_key" ON "MembershipPlan"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "Membership_tenantId_workspaceId_status_idx" ON "Membership"("tenantId", "workspaceId", "status");

-- CreateIndex
CREATE INDEX "Membership_tenantId_customerId_idx" ON "Membership"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "Membership_tenantId_planId_idx" ON "Membership"("tenantId", "planId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_tenantId_provider_providerId_key" ON "Membership"("tenantId", "provider", "providerId");

-- CreateIndex
CREATE INDEX "MembershipCharge_tenantId_membershipId_idx" ON "MembershipCharge"("tenantId", "membershipId");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipCharge_tenantId_paymentId_key" ON "MembershipCharge"("tenantId", "paymentId");

-- AddForeignKey
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_planId_fkey" FOREIGN KEY ("planId") REFERENCES "MembershipPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipCharge" ADD CONSTRAINT "MembershipCharge_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['MembershipPlan', 'Membership', 'MembershipCharge']) AS t;
