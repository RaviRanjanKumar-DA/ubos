-- 8.7 Registrations ordered inside UBOS and done by partners.
CREATE TABLE "SetupPartner" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "email" TEXT NOT NULL,
    "mobile" TEXT,
    "city" TEXT,
    "membershipNo" TEXT,
    "payTo" TEXT,
    "commissionPct" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SetupPartner_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SetupPartnerLogin" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SetupPartnerLogin_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SetupPartnerSession" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SetupPartnerSession_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SetupOffer" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "stepKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "papers" TEXT,
    "feePaise" INTEGER NOT NULL,
    "chargePaise" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SetupOffer_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ServiceRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "partnerKind" TEXT NOT NULL,
    "partnerName" TEXT NOT NULL,
    "stepKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "feePaise" INTEGER NOT NULL,
    "chargePaise" INTEGER NOT NULL,
    "gstPaise" INTEGER NOT NULL,
    "commissionPaise" INTEGER NOT NULL DEFAULT 0,
    "orderId" TEXT,
    "status" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactMobile" TEXT,
    "note" TEXT,
    "reference" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "partnerToldAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "closedNote" TEXT,
    "feePaidAt" TIMESTAMP(3),
    "feePaidBy" TEXT,
    "commissionPaidAt" TIMESTAMP(3),
    "commissionPaidRef" TEXT,
    "refundedAt" TIMESTAMP(3),
    "refundRef" TEXT,
    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ServiceMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceMessage_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ServicePaper" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "documentId" TEXT,
    "fileKey" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "sha256" TEXT,
    "savedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServicePaper_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SetupPartner_email_key" ON "SetupPartner"("email");
CREATE INDEX "SetupPartnerLogin_partnerId_idx" ON "SetupPartnerLogin"("partnerId");
CREATE UNIQUE INDEX "SetupPartnerSession_tokenHash_key" ON "SetupPartnerSession"("tokenHash");
CREATE INDEX "SetupPartnerSession_partnerId_idx" ON "SetupPartnerSession"("partnerId");
CREATE INDEX "SetupOffer_partnerId_idx" ON "SetupOffer"("partnerId");
CREATE UNIQUE INDEX "ServiceRequest_number_key" ON "ServiceRequest"("number");
CREATE UNIQUE INDEX "ServiceRequest_orderId_key" ON "ServiceRequest"("orderId");
CREATE INDEX "ServiceRequest_tenantId_createdAt_idx" ON "ServiceRequest"("tenantId", "createdAt");
CREATE INDEX "ServiceRequest_partnerId_status_idx" ON "ServiceRequest"("partnerId", "status");
CREATE INDEX "ServiceMessage_tenantId_requestId_createdAt_idx" ON "ServiceMessage"("tenantId", "requestId", "createdAt");
CREATE INDEX "ServicePaper_tenantId_requestId_idx" ON "ServicePaper"("tenantId", "requestId");
CREATE UNIQUE INDEX "ServicePaper_requestId_documentId_key" ON "ServicePaper"("requestId", "documentId");
ALTER TABLE "ServiceMessage" ADD CONSTRAINT "ServiceMessage_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServicePaper" ADD CONSTRAINT "ServicePaper_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partners, their sign-ins and offers belong to the platform: the tenant role cannot reach them.
ALTER TABLE "SetupPartner" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SetupPartnerLogin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SetupPartnerSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SetupOffer" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "SetupPartner", "SetupPartnerLogin", "SetupPartnerSession", "SetupOffer" FROM ubos_app;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ServiceRequest','ServiceMessage','ServicePaper']) AS t;
