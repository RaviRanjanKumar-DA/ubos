-- Slice 7.3: sandbox (a test copy of an organization).
ALTER TABLE "Tenant" ADD COLUMN "sandboxOfId" TEXT, ADD COLUMN "sandboxExpiresAt" TIMESTAMP(3), ADD COLUMN "sandboxCreatedBy" TEXT;
CREATE INDEX "Tenant_sandboxOfId_idx" ON "Tenant"("sandboxOfId");

CREATE TABLE "SandboxOutbox" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "channel" TEXT NOT NULL DEFAULT 'email', "to" TEXT NOT NULL,
  "subject" TEXT NOT NULL, "body" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SandboxOutbox_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SandboxOutbox_tenantId_at_idx" ON "SandboxOutbox"("tenantId", "at");

CREATE TABLE "SandboxLink" (
  "id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "model" TEXT NOT NULL, "liveId" TEXT NOT NULL, "sandboxId" TEXT NOT NULL,
  CONSTRAINT "SandboxLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SandboxLink_tenantId_sandboxId_key" ON "SandboxLink"("tenantId", "sandboxId");
CREATE INDEX "SandboxLink_tenantId_model_liveId_idx" ON "SandboxLink"("tenantId", "model", "liveId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['SandboxOutbox','SandboxLink']) AS t;
