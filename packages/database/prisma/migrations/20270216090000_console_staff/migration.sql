-- 8.36 Team and roles in the Platform Console. People already there keep their role and full access.
ALTER TABLE "PlatformUser" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "roleId" TEXT,
ADD COLUMN "tempPasswordUntil" TIMESTAMP(3),
ADD COLUMN "twoFactorRequired" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PlatformRole" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "permissions" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformRole_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformRole_name_key" ON "PlatformRole"("name");
ALTER TABLE "PlatformUser" ADD CONSTRAINT "PlatformUser_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "PlatformRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What console people did, newest first, without reading every organization's rows.
CREATE INDEX "AuditLog_console_idx" ON "AuditLog"("id") WHERE "actorType" = 'platform_user';

-- Owner only: the customer side can never read or write it.
ALTER TABLE "PlatformRole" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformRole" FROM ubos_app;
