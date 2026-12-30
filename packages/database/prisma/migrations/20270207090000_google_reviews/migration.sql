-- CreateTable
CREATE TABLE "ReviewSetup" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reviewUrl" TEXT,
    "intro" TEXT,
    "onTicketResolved" BOOLEAN NOT NULL DEFAULT false,
    "onProcessCompleted" BOOLEAN NOT NULL DEFAULT false,
    "onSurvey" BOOLEAN NOT NULL DEFAULT true,
    "delayHours" INTEGER NOT NULL DEFAULT 24,
    "tokensEncrypted" TEXT,
    "googleStatus" TEXT NOT NULL DEFAULT 'none',
    "location" TEXT,
    "locationTitle" TEXT,
    "averageRating" DOUBLE PRECISION,
    "totalReviews" INTEGER,
    "lastSyncAt" TIMESTAMP(3),
    "lastFullAt" TIMESTAMP(3),
    "lastError" TEXT,
    "connectedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "tokenHash" TEXT,
    "sendAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "problem" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoogleReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "reviewer" TEXT,
    "stars" INTEGER NOT NULL,
    "comment" TEXT,
    "writtenAt" TIMESTAMP(3) NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL,
    "reply" TEXT,
    "replyAt" TIMESTAMP(3),
    "replyState" TEXT,
    "replyProblem" TEXT,
    "repliedById" TEXT,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GoogleReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReviewSetup_tenantId_workspaceId_key" ON "ReviewSetup"("tenantId", "workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ReviewRequest_tokenHash_key" ON "ReviewRequest"("tokenHash");

-- CreateIndex
CREATE INDEX "ReviewRequest_tenantId_workspaceId_createdAt_idx" ON "ReviewRequest"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "ReviewRequest_tenantId_customerId_idx" ON "ReviewRequest"("tenantId", "customerId");

-- CreateIndex
CREATE INDEX "ReviewRequest_tenantId_status_sendAt_idx" ON "ReviewRequest"("tenantId", "status", "sendAt");

-- CreateIndex
CREATE INDEX "GoogleReview_tenantId_workspaceId_writtenAt_idx" ON "GoogleReview"("tenantId", "workspaceId", "writtenAt");

-- CreateIndex
CREATE UNIQUE INDEX "GoogleReview_tenantId_workspaceId_reviewId_key" ON "GoogleReview"("tenantId", "workspaceId", "reviewId");

-- AddForeignKey
ALTER TABLE "ReviewRequest" ADD CONSTRAINT "ReviewRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ReviewSetup','ReviewRequest','GoogleReview']) AS t;

-- A service of its own on the licence. Whoever has the marketing module today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.reviews' FROM "PlanFeature" WHERE "featureKey" = 'module.marketing'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.reviews', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.marketing'
ON CONFLICT DO NOTHING;
