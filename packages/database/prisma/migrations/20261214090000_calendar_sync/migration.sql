-- Slice 5.16: Google and Outlook calendar sync, one calendar per person.
CREATE TABLE "CalendarAccount" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "userId" TEXT NOT NULL, "provider" TEXT NOT NULL, "email" TEXT NOT NULL,
  "tokensEncrypted" TEXT, "status" TEXT NOT NULL DEFAULT 'active', "pushTasks" BOOLEAN NOT NULL DEFAULT false, "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSyncAt" TIMESTAMP(3), "lastError" TEXT, "pushed" INTEGER NOT NULL DEFAULT 0, "pulled" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CalendarAccount_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CalendarAccount_tenantId_userId_provider_key" ON "CalendarAccount"("tenantId", "userId", "provider");
CREATE INDEX "CalendarAccount_status_lastSyncAt_idx" ON "CalendarAccount"("status", "lastSyncAt");

-- A UBOS task and the event it became in the outside calendar.
CREATE TABLE "CalendarLink" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "accountId" TEXT NOT NULL, "taskId" TEXT NOT NULL, "externalId" TEXT NOT NULL,
  "pushedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "pulledAt" TIMESTAMP(3), CONSTRAINT "CalendarLink_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CalendarLink_accountId_taskId_key" ON "CalendarLink"("accountId", "taskId");
CREATE UNIQUE INDEX "CalendarLink_accountId_externalId_key" ON "CalendarLink"("accountId", "externalId");
CREATE INDEX "CalendarLink_tenantId_taskId_idx" ON "CalendarLink"("tenantId", "taskId");

-- Times taken by the person's other events. Only the time is kept, never the title or guests.
CREATE TABLE "CalendarBusy" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "accountId" TEXT NOT NULL, "userId" TEXT NOT NULL, "externalId" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL, "endAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "CalendarBusy_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CalendarBusy_accountId_externalId_key" ON "CalendarBusy"("accountId", "externalId");
CREATE INDEX "CalendarBusy_tenantId_userId_startAt_idx" ON "CalendarBusy"("tenantId", "userId", "startAt");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CalendarAccount', 'CalendarLink', 'CalendarBusy']) AS t;
