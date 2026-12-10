-- Slice 6.1: custom modules (your own objects, fields, records, links and rules).
CREATE TABLE "CustomObject" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "key" TEXT NOT NULL, "name" TEXT NOT NULL, "pluralName" TEXT NOT NULL,
  "icon" TEXT NOT NULL DEFAULT 'box', "description" TEXT, "workspaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[], "roleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "titleFieldKey" TEXT, "nextNumber" INTEGER NOT NULL DEFAULT 1, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CustomObject_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CustomObject_tenantId_key_key" ON "CustomObject"("tenantId", "key");

CREATE TABLE "CustomField" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "objectId" TEXT NOT NULL, "key" TEXT NOT NULL, "label" TEXT NOT NULL, "type" TEXT NOT NULL,
  "options" TEXT[] DEFAULT ARRAY[]::TEXT[], "targetObjectId" TEXT, "required" BOOLEAN NOT NULL DEFAULT false, "showInList" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0, "isArchived" BOOLEAN NOT NULL DEFAULT false, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomField_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CustomField_objectId_key_key" ON "CustomField"("objectId", "key");
ALTER TABLE "CustomField" ADD CONSTRAINT "CustomField_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "CustomObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CustomRecord" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "objectId" TEXT NOT NULL, "workspaceId" TEXT NOT NULL, "ownerId" TEXT NOT NULL,
  "number" INTEGER NOT NULL, "title" TEXT NOT NULL, "data" JSONB NOT NULL DEFAULT '{}', "createdById" TEXT NOT NULL, "deletedAt" TIMESTAMP(3), "deletedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CustomRecord_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "CustomRecord_objectId_number_key" ON "CustomRecord"("objectId", "number");
CREATE INDEX "CustomRecord_tenantId_objectId_workspaceId_idx" ON "CustomRecord"("tenantId", "objectId", "workspaceId");
CREATE INDEX "CustomRecord_tenantId_ownerId_idx" ON "CustomRecord"("tenantId", "ownerId");

-- Links from a record's link fields, so a lead, a customer or another record can list what points at it.
CREATE TABLE "CustomRecordLink" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "recordId" TEXT NOT NULL, "fieldKey" TEXT NOT NULL, "kind" TEXT NOT NULL, "targetId" TEXT NOT NULL,
  CONSTRAINT "CustomRecordLink_pkey" PRIMARY KEY ("id"));
CREATE INDEX "CustomRecordLink_tenantId_kind_targetId_idx" ON "CustomRecordLink"("tenantId", "kind", "targetId");
CREATE INDEX "CustomRecordLink_recordId_idx" ON "CustomRecordLink"("recordId");

-- When a record is added or changed and matches the conditions, do these actions.
CREATE TABLE "CustomRule" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "objectId" TEXT NOT NULL, "name" TEXT NOT NULL, "trigger" TEXT NOT NULL,
  "watchField" TEXT, "conditions" JSONB NOT NULL DEFAULT '[]', "actions" JSONB NOT NULL DEFAULT '[]', "isActive" BOOLEAN NOT NULL DEFAULT true,
  "runs" INTEGER NOT NULL DEFAULT 0, "lastRunAt" TIMESTAMP(3), "lastError" TEXT, "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "CustomRule_pkey" PRIMARY KEY ("id"));
CREATE INDEX "CustomRule_tenantId_objectId_idx" ON "CustomRule"("tenantId", "objectId");

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CustomObject', 'CustomField', 'CustomRecord', 'CustomRecordLink', 'CustomRule']) AS t;
