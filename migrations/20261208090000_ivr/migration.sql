-- Slice 5.9: IVR numbers and routing decisions; voicemail on calls.
ALTER TABLE "Call" ADD COLUMN "isVoicemail" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "voicemailDroppedAt" TIMESTAMP(3);
CREATE TABLE "IvrNumber" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "name" TEXT NOT NULL, "number" TEXT NOT NULL, "provider" TEXT NOT NULL DEFAULT 'callerdesk',
  "routingToken" TEXT NOT NULL, "greeting" TEXT, "afterHoursText" TEXT, "hours" JSONB NOT NULL DEFAULT '[]', "holidays" TEXT[] DEFAULT ARRAY[]::TEXT[], "menu" JSONB NOT NULL DEFAULT '[]',
  "strategy" TEXT NOT NULL DEFAULT 'owner_first', "ringSeconds" INTEGER NOT NULL DEFAULT 25, "afterHoursAction" TEXT NOT NULL DEFAULT 'voicemail', "cursor" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "IvrNumber_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "IvrNumber_routingToken_key" ON "IvrNumber"("routingToken");
CREATE INDEX "IvrNumber_tenantId_workspaceId_idx" ON "IvrNumber"("tenantId", "workspaceId");
CREATE TABLE "IvrEvent" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "ivrId" TEXT NOT NULL, "callSid" TEXT, "caller" TEXT, "digits" TEXT, "option" TEXT, "action" TEXT NOT NULL,
  "afterHours" BOOLEAN NOT NULL DEFAULT false, "targetIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "leadId" TEXT, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "IvrEvent_pkey" PRIMARY KEY ("id"));
CREATE INDEX "IvrEvent_tenantId_ivrId_at_idx" ON "IvrEvent"("tenantId", "ivrId", "at");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['IvrNumber', 'IvrEvent']) AS t;
