-- Slice 5.2: accounting sync (Tally XML, Zoho Books): one connection per provider, what has been sent where, and a sync log.
CREATE TABLE "AccountingLink" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "provider" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'active', "configEncrypted" TEXT, "settings" JSONB NOT NULL DEFAULT '{}',
  "syncFrom" TIMESTAMP(3), "autoSync" BOOLEAN NOT NULL DEFAULT false, "lastSyncAt" TIMESTAMP(3), "lastError" TEXT, "connectedById" TEXT, "connectedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AccountingLink_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "AccountingLink_tenantId_provider_key" ON "AccountingLink"("tenantId", "provider");
CREATE TABLE "AccountingRecord" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "provider" TEXT NOT NULL, "entity" TEXT NOT NULL, "entityId" TEXT NOT NULL, "externalId" TEXT,
  "state" TEXT NOT NULL DEFAULT 'synced', "fingerprint" TEXT, "error" TEXT, "syncedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "AccountingRecord_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "AccountingRecord_tenantId_provider_entity_entityId_key" ON "AccountingRecord"("tenantId", "provider", "entity", "entityId");
CREATE INDEX "AccountingRecord_tenantId_provider_externalId_idx" ON "AccountingRecord"("tenantId", "provider", "externalId");
CREATE INDEX "AccountingRecord_tenantId_provider_state_idx" ON "AccountingRecord"("tenantId", "provider", "state");
CREATE TABLE "AccountingSyncRun" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "provider" TEXT NOT NULL, "kind" TEXT NOT NULL, "trigger" TEXT NOT NULL DEFAULT 'manual', "status" TEXT NOT NULL DEFAULT 'running',
  "counts" JSONB NOT NULL DEFAULT '{}', "errors" JSONB NOT NULL DEFAULT '[]', "fromDate" TIMESTAMP(3), "toDate" TIMESTAMP(3), "byUserId" TEXT,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finishedAt" TIMESTAMP(3), CONSTRAINT "AccountingSyncRun_pkey" PRIMARY KEY ("id"));
CREATE INDEX "AccountingSyncRun_tenantId_provider_startedAt_idx" ON "AccountingSyncRun"("tenantId", "provider", "startedAt");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['AccountingLink', 'AccountingRecord', 'AccountingSyncRun']) AS t;
