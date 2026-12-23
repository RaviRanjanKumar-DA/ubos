-- UBOS Calling: the owner's CallerDesk (partner) account, given to customers per licence from the Platform Console.
CREATE TABLE "PlatformCallingAccount" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "authCodeEnc" TEXT NOT NULL,
  "webhookTokenEnc" TEXT NOT NULL,
  "apiBase" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "lastEventAt" TIMESTAMP(3),
  "lastError" TEXT,
  "lastErrorAt" TIMESTAMP(3),
  "unroutedCount" INTEGER NOT NULL DEFAULT 0,
  "lastUnroutedNumber" TEXT,
  "lastUnroutedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformCallingAccount_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ManagedCalling" (
  "tenantId" TEXT NOT NULL,
  "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "monthlyMinutes" INTEGER,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManagedCalling_pkey" PRIMARY KEY ("tenantId")
);
-- One number belongs to one customer only: numberKey is the number without spaces, 0 or +91.
CREATE TABLE "ManagedCallNumber" (
  "numberKey" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManagedCallNumber_pkey" PRIMARY KEY ("numberKey")
);
CREATE INDEX "ManagedCallNumber_tenantId_idx" ON "ManagedCallNumber"("tenantId");
ALTER TABLE "ManagedCalling" ADD CONSTRAINT "ManagedCalling_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ManagedCallNumber" ADD CONSTRAINT "ManagedCallNumber_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Owner only: the customer side can never read or write these.
ALTER TABLE "PlatformCallingAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ManagedCalling" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ManagedCallNumber" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformCallingAccount", "ManagedCalling", "ManagedCallNumber" FROM ubos_app;

-- Click-to-call requests sent to a cloud provider, so its call report finds the right lead and person.
CREATE TABLE "CloudDial" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "ref" TEXT,
  "agentKey" TEXT NOT NULL,
  "customerKey" TEXT NOT NULL,
  "customer" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CloudDial_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CloudDial_provider_ref_idx" ON "CloudDial"("provider", "ref");
CREATE INDEX "CloudDial_provider_customerKey_createdAt_idx" ON "CloudDial"("provider", "customerKey", "createdAt");
CREATE INDEX "CloudDial_tenantId_createdAt_idx" ON "CloudDial"("tenantId", "createdAt");
CREATE INDEX "Call_tenantId_provider_startedAt_idx" ON "Call"("tenantId", "provider", "startedAt");
SELECT ubos_enable_tenant_rls('CloudDial');
