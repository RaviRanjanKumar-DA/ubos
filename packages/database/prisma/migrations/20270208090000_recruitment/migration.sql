-- CreateTable
CREATE TABLE "RecruitSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "about" TEXT,
    "keepMonths" INTEGER NOT NULL DEFAULT 12,
    "offerText" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecruitSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobOpening" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "departmentId" TEXT,
    "employmentType" TEXT NOT NULL DEFAULT 'full_time',
    "place" TEXT NOT NULL DEFAULT 'office',
    "city" TEXT,
    "openings" INTEGER NOT NULL DEFAULT 1,
    "yearsMin" INTEGER,
    "yearsMax" INTEGER,
    "skills" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "payMinPaise" INTEGER,
    "payMaxPaise" INTEGER,
    "payPer" TEXT NOT NULL DEFAULT 'month',
    "showPay" BOOLEAN NOT NULL DEFAULT true,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "publishedAt" TIMESTAMP(3),
    "closesOn" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobCandidate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "email" TEXT,
    "city" TEXT,
    "years" DOUBLE PRECISION,
    "payNow" TEXT,
    "payWanted" TEXT,
    "noticeDays" INTEGER,
    "message" TEXT,
    "answers" JSONB NOT NULL DEFAULT '[]',
    "source" TEXT NOT NULL DEFAULT 'page',
    "stage" TEXT NOT NULL DEFAULT 'applied',
    "stageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT,
    "resumeKey" TEXT,
    "resumeName" TEXT,
    "resumeType" TEXT,
    "uploadHash" TEXT,
    "uploadUntil" TIMESTAMP(3),
    "consentAt" TIMESTAMP(3),
    "employeeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobNote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'note',
    "text" TEXT NOT NULL,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobInterview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 30,
    "mode" TEXT NOT NULL,
    "place" TEXT,
    "interviewerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "taskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'planned',
    "changes" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobInterview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobFeedback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "advice" TEXT NOT NULL,
    "text" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobOffer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "ctcPaise" INTEGER NOT NULL,
    "joiningOn" TEXT NOT NULL,
    "validUntil" TEXT NOT NULL,
    "letter" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "tokenHash" TEXT,
    "sentAt" TIMESTAMP(3),
    "viewedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "acceptedName" TEXT,
    "acceptedIp" TEXT,
    "declineReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobOffer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecruitSetting_tenantId_key" ON "RecruitSetting"("tenantId");

-- CreateIndex
CREATE INDEX "JobOpening_tenantId_status_idx" ON "JobOpening"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "JobOpening_tenantId_slug_key" ON "JobOpening"("tenantId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "JobCandidate_uploadHash_key" ON "JobCandidate"("uploadHash");

-- CreateIndex
CREATE INDEX "JobCandidate_tenantId_stage_stageAt_idx" ON "JobCandidate"("tenantId", "stage", "stageAt");

-- CreateIndex
CREATE UNIQUE INDEX "JobCandidate_tenantId_jobId_mobile_key" ON "JobCandidate"("tenantId", "jobId", "mobile");

-- CreateIndex
CREATE INDEX "JobNote_tenantId_candidateId_createdAt_idx" ON "JobNote"("tenantId", "candidateId", "createdAt");

-- CreateIndex
CREATE INDEX "JobInterview_tenantId_candidateId_idx" ON "JobInterview"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "JobInterview_tenantId_status_startsAt_idx" ON "JobInterview"("tenantId", "status", "startsAt");

-- CreateIndex
CREATE INDEX "JobFeedback_tenantId_interviewId_idx" ON "JobFeedback"("tenantId", "interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "JobFeedback_interviewId_userId_key" ON "JobFeedback"("interviewId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "JobOffer_tokenHash_key" ON "JobOffer"("tokenHash");

-- CreateIndex
CREATE INDEX "JobOffer_tenantId_candidateId_idx" ON "JobOffer"("tenantId", "candidateId");

-- AddForeignKey
ALTER TABLE "JobCandidate" ADD CONSTRAINT "JobCandidate_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "JobOpening"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobNote" ADD CONSTRAINT "JobNote_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "JobCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobInterview" ADD CONSTRAINT "JobInterview_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "JobCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobFeedback" ADD CONSTRAINT "JobFeedback_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "JobInterview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobOffer" ADD CONSTRAINT "JobOffer_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "JobCandidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['RecruitSetting','JobOpening','JobCandidate','JobNote','JobInterview','JobFeedback','JobOffer']) AS t;

-- A service of its own on the licence. Whoever has the HR module today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.recruitment' FROM "PlanFeature" WHERE "featureKey" = 'module.hrms'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.recruitment', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.hrms'
ON CONFLICT DO NOTHING;
