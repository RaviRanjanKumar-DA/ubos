-- Slice 5.12: field sales (duty days with the route travelled, visits with check-in / check-out, customer places, beat plans).
CREATE TABLE "FieldDuty" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "userId" TEXT NOT NULL, "day" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL, "endedAt" TIMESTAMP(3), "startLat" DOUBLE PRECISION, "startLng" DOUBLE PRECISION, "endLat" DOUBLE PRECISION,
  "endLng" DOUBLE PRECISION, "endedBy" TEXT, "km" DOUBLE PRECISION, "source" TEXT NOT NULL DEFAULT 'web',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "FieldDuty_pkey" PRIMARY KEY ("id"));
CREATE INDEX "FieldDuty_tenantId_userId_day_idx" ON "FieldDuty"("tenantId", "userId", "day");
CREATE INDEX "FieldDuty_tenantId_workspaceId_day_idx" ON "FieldDuty"("tenantId", "workspaceId", "day");
CREATE UNIQUE INDEX "FieldDuty_one_open_per_user" ON "FieldDuty"("tenantId", "userId") WHERE "endedAt" IS NULL;

CREATE TABLE "FieldPing" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "dutyId" TEXT NOT NULL, "userId" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL, "lng" DOUBLE PRECISION NOT NULL, "accuracyM" DOUBLE PRECISION, CONSTRAINT "FieldPing_pkey" PRIMARY KEY ("id"));
CREATE INDEX "FieldPing_tenantId_dutyId_at_idx" ON "FieldPing"("tenantId", "dutyId", "at");
ALTER TABLE "FieldPing" ADD CONSTRAINT "FieldPing_dutyId_fkey" FOREIGN KEY ("dutyId") REFERENCES "FieldDuty"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "FieldPlace" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL, "address" TEXT, "source" TEXT NOT NULL DEFAULT 'visit', "setById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "FieldPlace_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "FieldPlace_tenantId_customerId_key" ON "FieldPlace"("tenantId", "customerId");
CREATE INDEX "FieldPlace_tenantId_lat_lng_idx" ON "FieldPlace"("tenantId", "lat", "lng");

CREATE TABLE "BeatPlan" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "name" TEXT NOT NULL, "assigneeId" TEXT NOT NULL,
  "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[], "notes" TEXT, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "BeatPlan_pkey" PRIMARY KEY ("id"));
CREATE INDEX "BeatPlan_tenantId_workspaceId_assigneeId_idx" ON "BeatPlan"("tenantId", "workspaceId", "assigneeId");

CREATE TABLE "BeatStop" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "beatId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "position" INTEGER NOT NULL DEFAULT 0,
  "note" TEXT, "removedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "BeatStop_pkey" PRIMARY KEY ("id"));
CREATE INDEX "BeatStop_tenantId_beatId_idx" ON "BeatStop"("tenantId", "beatId");
ALTER TABLE "BeatStop" ADD CONSTRAINT "BeatStop_beatId_fkey" FOREIGN KEY ("beatId") REFERENCES "BeatPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "FieldVisit" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "userId" TEXT NOT NULL, "leadId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL, "dutyId" TEXT, "beatStopId" TEXT, "purpose" TEXT NOT NULL DEFAULT 'sales', "checkInAt" TIMESTAMP(3) NOT NULL,
  "inLat" DOUBLE PRECISION, "inLng" DOUBLE PRECISION, "inAccuracyM" DOUBLE PRECISION, "placeState" TEXT, "placeMetres" INTEGER,
  "checkOutAt" TIMESTAMP(3), "outLat" DOUBLE PRECISION, "outLng" DOUBLE PRECISION, "outcome" TEXT, "notes" TEXT, "nextFollowUpAt" TIMESTAMP(3),
  "voiceKey" TEXT, "voiceMime" TEXT, "voiceBytes" INTEGER NOT NULL DEFAULT 0, "voiceSec" INTEGER, "source" TEXT NOT NULL DEFAULT 'web',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "FieldVisit_pkey" PRIMARY KEY ("id"));
CREATE INDEX "FieldVisit_tenantId_workspaceId_checkInAt_idx" ON "FieldVisit"("tenantId", "workspaceId", "checkInAt");
CREATE INDEX "FieldVisit_tenantId_userId_checkInAt_idx" ON "FieldVisit"("tenantId", "userId", "checkInAt");
CREATE INDEX "FieldVisit_tenantId_leadId_idx" ON "FieldVisit"("tenantId", "leadId");
CREATE UNIQUE INDEX "FieldVisit_one_open_per_user" ON "FieldVisit"("tenantId", "userId") WHERE "checkOutAt" IS NULL;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['FieldDuty', 'FieldPing', 'FieldPlace', 'BeatPlan', 'BeatStop', 'FieldVisit']) AS t;
