-- CreateTable
CREATE TABLE "Batch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "teacherId" TEXT,
    "days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "startTime" TEXT,
    "endTime" TEXT,
    "room" TEXT,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "capacity" INTEGER,
    "feeKind" TEXT NOT NULL DEFAULT 'none',
    "feePaise" INTEGER NOT NULL DEFAULT 0,
    "feeDay" INTEGER NOT NULL DEFAULT 5,
    "autoBill" BOOLEAN NOT NULL DEFAULT false,
    "autoBillById" TEXT,
    "autoBillNote" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchStudent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "rollNo" INTEGER NOT NULL,
    "joinedOn" DATE NOT NULL,
    "leftOn" DATE,
    "feePaise" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BatchStudent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentParent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relation" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "canMessage" BOOLEAN NOT NULL DEFAULT true,
    "agreedAt" TIMESTAMP(3) NOT NULL,
    "agreedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentParent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchClass" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "held" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "takenById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchClass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchMark" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "mark" TEXT NOT NULL,

    CONSTRAINT "BatchMark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchFee" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BatchFee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "occasions" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ParentMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "occasion" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "templateId" TEXT,
    "params" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "sendAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ParentMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Batch_tenantId_workspaceId_isArchived_idx" ON "Batch"("tenantId", "workspaceId", "isArchived");

-- CreateIndex
CREATE INDEX "Batch_tenantId_autoBill_idx" ON "Batch"("tenantId", "autoBill");

-- CreateIndex
CREATE INDEX "BatchStudent_tenantId_customerId_idx" ON "BatchStudent"("tenantId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchStudent_batchId_customerId_key" ON "BatchStudent"("batchId", "customerId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchStudent_batchId_rollNo_key" ON "BatchStudent"("batchId", "rollNo");

-- CreateIndex
CREATE UNIQUE INDEX "StudentParent_customerId_key" ON "StudentParent"("customerId");

-- CreateIndex
CREATE INDEX "StudentParent_tenantId_mobile_idx" ON "StudentParent"("tenantId", "mobile");

-- CreateIndex
CREATE INDEX "BatchClass_tenantId_date_idx" ON "BatchClass"("tenantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BatchClass_batchId_date_key" ON "BatchClass"("batchId", "date");

-- CreateIndex
CREATE INDEX "BatchMark_tenantId_studentId_idx" ON "BatchMark"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchMark_classId_studentId_key" ON "BatchMark"("classId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "BatchFee_invoiceId_key" ON "BatchFee"("invoiceId");

-- CreateIndex
CREATE INDEX "BatchFee_tenantId_period_idx" ON "BatchFee"("tenantId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "BatchFee_studentId_period_key" ON "BatchFee"("studentId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "BatchSetting_workspaceId_key" ON "BatchSetting"("workspaceId");

-- CreateIndex
CREATE INDEX "BatchSetting_tenantId_idx" ON "BatchSetting"("tenantId");

-- CreateIndex
CREATE INDEX "ParentMessage_tenantId_status_sendAfter_idx" ON "ParentMessage"("tenantId", "status", "sendAfter");

-- CreateIndex
CREATE INDEX "ParentMessage_tenantId_batchId_createdAt_idx" ON "ParentMessage"("tenantId", "batchId", "createdAt");

-- CreateIndex
CREATE INDEX "ParentMessage_tenantId_studentId_idx" ON "ParentMessage"("tenantId", "studentId");

-- CreateIndex
CREATE UNIQUE INDEX "ParentMessage_tenantId_key_key" ON "ParentMessage"("tenantId", "key");

-- AddForeignKey
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_packageId_fkey" FOREIGN KEY ("packageId") REFERENCES "Package"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchStudent" ADD CONSTRAINT "BatchStudent_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchClass" ADD CONSTRAINT "BatchClass_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchMark" ADD CONSTRAINT "BatchMark_classId_fkey" FOREIGN KEY ("classId") REFERENCES "BatchClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchMark" ADD CONSTRAINT "BatchMark_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "BatchStudent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchFee" ADD CONSTRAINT "BatchFee_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "BatchStudent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParentMessage" ADD CONSTRAINT "ParentMessage_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParentMessage" ADD CONSTRAINT "ParentMessage_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "BatchStudent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['Batch', 'BatchStudent', 'StudentParent', 'BatchClass', 'BatchMark', 'BatchFee', 'BatchSetting', 'ParentMessage']) AS t;
