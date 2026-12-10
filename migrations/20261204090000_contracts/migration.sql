-- Slice 5.5: contracts and e-signature (templates, contracts, signers, audit events).
CREATE TABLE "ContractTemplate" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT, "name" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'agreement', "body" TEXT NOT NULL,
  "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContractTemplate_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ContractTemplate_tenantId_workspaceId_isArchived_idx" ON "ContractTemplate"("tenantId", "workspaceId", "isArchived");
CREATE TABLE "Contract" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "number" TEXT NOT NULL, "title" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'agreement',
  "templateId" TEXT, "leadId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "quoteId" TEXT, "body" TEXT NOT NULL, "bodyHash" TEXT, "status" TEXT NOT NULL DEFAULT 'draft',
  "sequential" BOOLEAN NOT NULL DEFAULT true, "expiresAt" TIMESTAMP(3), "sentAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3), "voidReason" TEXT, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "Contract_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "Contract_tenantId_number_key" ON "Contract"("tenantId", "number");
CREATE INDEX "Contract_tenantId_leadId_idx" ON "Contract"("tenantId", "leadId");
CREATE INDEX "Contract_tenantId_workspaceId_status_idx" ON "Contract"("tenantId", "workspaceId", "status");
CREATE INDEX "Contract_tenantId_customerId_idx" ON "Contract"("tenantId", "customerId");
CREATE TABLE "ContractSigner" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "contractId" TEXT NOT NULL, "position" INTEGER NOT NULL, "role" TEXT NOT NULL DEFAULT 'customer',
  "name" TEXT NOT NULL, "email" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'pending', "tokenHash" TEXT, "otpHash" TEXT, "otpExpiresAt" TIMESTAMP(3), "otpAttempts" INTEGER NOT NULL DEFAULT 0,
  "signatureKey" TEXT, "signatureType" TEXT, "typedName" TEXT, "signedAt" TIMESTAMP(3), "signedIp" TEXT, "signedUa" TEXT, "viewedAt" TIMESTAMP(3), "declinedReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ContractSigner_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "ContractSigner_tokenHash_key" ON "ContractSigner"("tokenHash");
CREATE INDEX "ContractSigner_tenantId_contractId_idx" ON "ContractSigner"("tenantId", "contractId");
ALTER TABLE "ContractSigner" ADD CONSTRAINT "ContractSigner_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "ContractEvent" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "contractId" TEXT NOT NULL, "signerId" TEXT, "kind" TEXT NOT NULL, "ip" TEXT, "userAgent" TEXT, "data" JSONB,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "ContractEvent_pkey" PRIMARY KEY ("id"));
CREATE INDEX "ContractEvent_tenantId_contractId_at_idx" ON "ContractEvent"("tenantId", "contractId", "at");
ALTER TABLE "ContractEvent" ADD CONSTRAINT "ContractEvent_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ContractTemplate', 'Contract', 'ContractSigner', 'ContractEvent']) AS t;
