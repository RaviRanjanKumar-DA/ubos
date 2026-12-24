-- Certificates (8.4). New tables only: nothing already saved changes.
CREATE TABLE "CertificateDesign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "look" JSONB NOT NULL,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CertificateDesign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CertificateDesign_tenantId_workspaceId_isArchived_idx" ON "CertificateDesign"("tenantId", "workspaceId", "isArchived");

CREATE TABLE "Certificate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "designId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'valid',
    "name" TEXT NOT NULL,
    "course" TEXT NOT NULL,
    "issuedOn" DATE NOT NULL,
    "look" JSONB NOT NULL,
    "email" TEXT,
    "emailStatus" TEXT NOT NULL DEFAULT 'none',
    "customerId" TEXT,
    "eventId" TEXT,
    "registrationId" TEXT,
    "packageId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Certificate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Certificate_tenantId_seq_key" ON "Certificate"("tenantId", "seq");
CREATE UNIQUE INDEX "Certificate_code_key" ON "Certificate"("code");
CREATE INDEX "Certificate_tenantId_workspaceId_createdAt_idx" ON "Certificate"("tenantId", "workspaceId", "createdAt");
CREATE INDEX "Certificate_tenantId_customerId_idx" ON "Certificate"("tenantId", "customerId");
CREATE INDEX "Certificate_tenantId_eventId_idx" ON "Certificate"("tenantId", "eventId");
CREATE INDEX "Certificate_tenantId_emailStatus_idx" ON "Certificate"("tenantId", "emailStatus");
ALTER TABLE "Certificate" ADD CONSTRAINT "Certificate_designId_fkey" FOREIGN KEY ("designId") REFERENCES "CertificateDesign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CertificateDesign', 'Certificate']) AS t;
