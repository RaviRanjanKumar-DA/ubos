-- Slice 6.3: partner and dealer portal. Partners sign in with an email code, register leads, see their leads' status
-- and their commissions; the team manages partners, commissions and channel sales reports.
CREATE TABLE "Partner" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'partner',
  "contactName" TEXT,
  "email" TEXT,
  "mobile" TEXT,
  "city" TEXT,
  "gstin" TEXT,
  "commissionPct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "commissionFlatPaise" INTEGER NOT NULL DEFAULT 0,
  "workspaceIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "managerId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active',
  "notes" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Partner_tenantId_code_key" ON "Partner"("tenantId", "code");
CREATE INDEX "Partner_tenantId_email_idx" ON "Partner"("tenantId", "email");

CREATE TABLE "PartnerLogin" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "ip" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PartnerLogin_tokenHash_key" ON "PartnerLogin"("tokenHash");

CREATE TABLE "PartnerSession" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ip" TEXT,
  "userAgent" TEXT,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PartnerSession_tokenHash_key" ON "PartnerSession"("tokenHash");
CREATE INDEX "PartnerSession_tenantId_partnerId_idx" ON "PartnerSession"("tenantId", "partnerId");

CREATE TABLE "PartnerCommission" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "partnerId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "basePaise" INTEGER NOT NULL,
  "pct" DOUBLE PRECISION NOT NULL,
  "flatPaise" INTEGER NOT NULL DEFAULT 0,
  "amountPaise" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "note" TEXT,
  "decidedById" TEXT,
  "decidedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "paidRef" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PartnerCommission_tenantId_partnerId_status_idx" ON "PartnerCommission"("tenantId", "partnerId", "status");
CREATE INDEX "PartnerCommission_tenantId_leadId_idx" ON "PartnerCommission"("tenantId", "leadId");

ALTER TABLE "Lead" ADD COLUMN "partnerId" TEXT;
CREATE INDEX "Lead_tenantId_partnerId_idx" ON "Lead"("tenantId", "partnerId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Partner', 'PartnerLogin', 'PartnerSession', 'PartnerCommission']) AS t;
