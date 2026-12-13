-- Slice 6.9: security and compliance pack (ISO 27001 Annex A register, policies with acknowledgements, evidence,
-- incidents with CERT-In / DPDP clocks, risks, restore drills) and the platform key-rotation log.
-- CreateTable
CREATE TABLE "ComplianceControl" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "controlId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'not_started',
    "justification" TEXT,
    "notes" TEXT,
    "ownerId" TEXT,
    "reviewAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComplianceControl_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplianceEvidence" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "controlIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "incidentId" TEXT,
    "drillId" TEXT,
    "storageKey" TEXT,
    "fileName" TEXT,
    "mime" TEXT,
    "size" INTEGER,
    "sha256" TEXT,
    "url" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplianceEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompliancePolicy" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "draftBody" TEXT,
    "draftTitle" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "requireAck" BOOLEAN NOT NULL DEFAULT true,
    "reviewAt" TIMESTAMP(3),
    "controlIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompliancePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyAck" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "ackAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,

    CONSTRAINT "PolicyAck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SecurityIncident" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "status" TEXT NOT NULL DEFAULT 'reported',
    "detectedAt" TIMESTAMP(3) NOT NULL,
    "reportedById" TEXT NOT NULL,
    "ownerId" TEXT,
    "certInReportable" BOOLEAN NOT NULL DEFAULT false,
    "certInReportedAt" TIMESTAMP(3),
    "certInReference" TEXT,
    "personalData" BOOLEAN NOT NULL DEFAULT false,
    "affectedCount" INTEGER,
    "dpbNotifiedAt" TIMESTAMP(3),
    "peopleNotifiedAt" TIMESTAMP(3),
    "rootCause" TEXT,
    "lessons" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SecurityIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentNote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'note',
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IncidentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplianceRisk" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "asset" TEXT,
    "threat" TEXT,
    "likelihood" INTEGER NOT NULL,
    "impact" INTEGER NOT NULL,
    "treatment" TEXT NOT NULL DEFAULT 'mitigate',
    "plan" TEXT,
    "residualLikelihood" INTEGER,
    "residualImpact" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'open',
    "ownerId" TEXT,
    "controlIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reviewAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComplianceRisk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RestoreDrill" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "performedAt" TIMESTAMP(3) NOT NULL,
    "scope" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "minutes" INTEGER,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RestoreDrill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeyRotation" (
    "id" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "startedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "values" INTEGER NOT NULL DEFAULT 0,
    "files" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "KeyRotation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComplianceControl_tenantId_controlId_key" ON "ComplianceControl"("tenantId", "controlId");

-- CreateIndex
CREATE INDEX "ComplianceEvidence_tenantId_idx" ON "ComplianceEvidence"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CompliancePolicy_tenantId_key_key" ON "CompliancePolicy"("tenantId", "key");

-- CreateIndex
CREATE INDEX "PolicyAck_tenantId_userId_idx" ON "PolicyAck"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PolicyAck_policyId_version_userId_key" ON "PolicyAck"("policyId", "version", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityIncident_tenantId_number_key" ON "SecurityIncident"("tenantId", "number");

-- CreateIndex
CREATE INDEX "IncidentNote_incidentId_idx" ON "IncidentNote"("incidentId");

-- CreateIndex
CREATE INDEX "ComplianceRisk_tenantId_idx" ON "ComplianceRisk"("tenantId");

-- CreateIndex
CREATE INDEX "RestoreDrill_tenantId_idx" ON "RestoreDrill"("tenantId");


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['ComplianceControl', 'ComplianceEvidence', 'CompliancePolicy', 'PolicyAck', 'SecurityIncident', 'IncidentNote', 'ComplianceRisk', 'RestoreDrill']) AS t;
