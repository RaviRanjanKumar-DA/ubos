-- Surveys and ratings (8.3). New tables only: nothing already saved changes.
CREATE TABLE "Survey" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "intro" TEXT,
    "thanks" TEXT,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "onTicketResolved" BOOLEAN NOT NULL DEFAULT false,
    "onProcessCompleted" BOOLEAN NOT NULL DEFAULT false,
    "delayHours" INTEGER NOT NULL DEFAULT 0,
    "lowRating" INTEGER NOT NULL DEFAULT 2,
    "openLink" BOOLEAN NOT NULL DEFAULT false,
    "openKey" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Survey_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Survey_openKey_key" ON "Survey"("openKey");
CREATE INDEX "Survey_tenantId_workspaceId_isArchived_idx" ON "Survey"("tenantId", "workspaceId", "isArchived");

CREATE TABLE "SurveyResponse" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'invite',
    "status" TEXT NOT NULL,
    "channel" TEXT,
    "customerId" TEXT,
    "leadId" TEXT,
    "ticketId" TEXT,
    "processRunId" TEXT,
    "tokenHash" TEXT,
    "sendAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "problem" TEXT,
    "rating" INTEGER,
    "comment" TEXT,
    "answers" JSONB NOT NULL DEFAULT '[]',
    "contactName" TEXT,
    "contactPhone" TEXT,
    "answeredAt" TIMESTAMP(3),
    "isLow" BOOLEAN NOT NULL DEFAULT false,
    "handledAt" TIMESTAMP(3),
    "handledById" TEXT,
    "handledNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SurveyResponse_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SurveyResponse_tokenHash_key" ON "SurveyResponse"("tokenHash");
CREATE INDEX "SurveyResponse_tenantId_surveyId_status_idx" ON "SurveyResponse"("tenantId", "surveyId", "status");
CREATE INDEX "SurveyResponse_tenantId_customerId_idx" ON "SurveyResponse"("tenantId", "customerId");
CREATE INDEX "SurveyResponse_tenantId_status_sendAt_idx" ON "SurveyResponse"("tenantId", "status", "sendAt");
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SurveyResponse" ADD CONSTRAINT "SurveyResponse_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Survey', 'SurveyResponse']) AS t;
