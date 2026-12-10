-- Slice 5.4: customer portal (settings, sign-in codes, sessions, shared documents).
CREATE TABLE "PortalSetting" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "isEnabled" BOOLEAN NOT NULL DEFAULT false, "title" TEXT NOT NULL, "welcome" TEXT,
  "brandColor" TEXT NOT NULL DEFAULT '#5b3fd6', "logoKey" TEXT, "logoType" TEXT, "supportEmail" TEXT, "supportPhone" TEXT,
  "showInvoices" BOOLEAN NOT NULL DEFAULT true, "showTickets" BOOLEAN NOT NULL DEFAULT true, "showAccess" BOOLEAN NOT NULL DEFAULT true, "showDocuments" BOOLEAN NOT NULL DEFAULT true,
  "smsTemplateId" TEXT, "ticketWorkspaceId" TEXT, "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "PortalSetting_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "PortalSetting_tenantId_key" ON "PortalSetting"("tenantId");
CREATE TABLE "PortalLogin" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "channel" TEXT NOT NULL, "codeHash" TEXT NOT NULL, "tokenHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0, "expiresAt" TIMESTAMP(3) NOT NULL, "usedAt" TIMESTAMP(3), "ip" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PortalLogin_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "PortalLogin_tokenHash_key" ON "PortalLogin"("tokenHash");
CREATE INDEX "PortalLogin_tenantId_customerId_createdAt_idx" ON "PortalLogin"("tenantId", "customerId", "createdAt");
CREATE TABLE "PortalSession" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "tokenHash" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "ip" TEXT, "userAgent" TEXT, "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PortalSession_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "PortalSession_tokenHash_key" ON "PortalSession"("tokenHash");
CREATE INDEX "PortalSession_tenantId_customerId_idx" ON "PortalSession"("tenantId", "customerId");
CREATE TABLE "PortalDocument" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "workspaceId" TEXT, "name" TEXT NOT NULL, "fileKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL, "size" INTEGER NOT NULL, "uploadedById" TEXT NOT NULL, "viewedAt" TIMESTAMP(3), "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "PortalDocument_pkey" PRIMARY KEY ("id"));
CREATE INDEX "PortalDocument_tenantId_customerId_isArchived_idx" ON "PortalDocument"("tenantId", "customerId", "isArchived");
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['PortalSetting', 'PortalLogin', 'PortalSession', 'PortalDocument']) AS t;
