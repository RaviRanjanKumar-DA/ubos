-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "filesLimitGb" INTEGER;

-- AlterTable
ALTER TABLE "PlatformSetting" ADD COLUMN     "filesLimitGb" INTEGER;

-- CreateTable
CREATE TABLE "FileFolder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "parentId" TEXT,
    "rootId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "personalOf" TEXT,
    "everyone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "trashId" TEXT,
    "deletedBy" TEXT,

    CONSTRAINT "FileFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileShare" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "level" TEXT NOT NULL,

    CONSTRAINT "FileShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SharedFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "trashId" TEXT,
    "deletedBy" TEXT,

    CONSTRAINT "SharedFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SharedFileVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "fileKey" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedFileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileUpload" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "fileId" TEXT,
    "name" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "fileKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "note" TEXT,
    "passwordHash" TEXT,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "downloads" INTEGER NOT NULL DEFAULT 0,
    "lastAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "FileLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "linksOn" BOOLEAN NOT NULL DEFAULT true,
    "linkMaxDays" INTEGER NOT NULL DEFAULT 30,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FileSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FileFolder_tenantId_parentId_idx" ON "FileFolder"("tenantId", "parentId");

-- CreateIndex
CREATE INDEX "FileFolder_tenantId_rootId_idx" ON "FileFolder"("tenantId", "rootId");

-- CreateIndex
CREATE INDEX "FileFolder_tenantId_trashId_idx" ON "FileFolder"("tenantId", "trashId");

-- CreateIndex
CREATE UNIQUE INDEX "FileFolder_tenantId_personalOf_key" ON "FileFolder"("tenantId", "personalOf");

-- CreateIndex
CREATE INDEX "FileShare_tenantId_kind_refId_idx" ON "FileShare"("tenantId", "kind", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "FileShare_rootId_kind_refId_key" ON "FileShare"("rootId", "kind", "refId");

-- CreateIndex
CREATE INDEX "SharedFile_tenantId_folderId_idx" ON "SharedFile"("tenantId", "folderId");

-- CreateIndex
CREATE INDEX "SharedFile_tenantId_rootId_idx" ON "SharedFile"("tenantId", "rootId");

-- CreateIndex
CREATE INDEX "SharedFile_tenantId_trashId_idx" ON "SharedFile"("tenantId", "trashId");

-- CreateIndex
CREATE INDEX "SharedFileVersion_tenantId_idx" ON "SharedFileVersion"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "SharedFileVersion_fileId_number_key" ON "SharedFileVersion"("fileId", "number");

-- CreateIndex
CREATE INDEX "FileUpload_tenantId_createdAt_idx" ON "FileUpload"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FileLink_tokenHash_key" ON "FileLink"("tokenHash");

-- CreateIndex
CREATE INDEX "FileLink_tenantId_fileId_idx" ON "FileLink"("tenantId", "fileId");

-- CreateIndex
CREATE UNIQUE INDEX "FileSetting_tenantId_key" ON "FileSetting"("tenantId");

-- AddForeignKey
ALTER TABLE "SharedFileVersion" ADD CONSTRAINT "SharedFileVersion_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "SharedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileLink" ADD CONSTRAINT "FileLink_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "SharedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['FileFolder','FileShare','SharedFile','SharedFileVersion','FileUpload','FileLink','FileSetting']) AS t;

-- A service of its own on the licence, part of the base module that everybody has.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.files' FROM "PlanFeature" WHERE "featureKey" = 'module.crm'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.files', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.crm'
ON CONFLICT DO NOTHING;
