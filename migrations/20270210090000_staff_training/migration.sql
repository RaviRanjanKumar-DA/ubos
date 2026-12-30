-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "forStaff" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TrainingPerson" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueOn" DATE,
    "assignedById" TEXT NOT NULL,
    "told" INTEGER NOT NULL DEFAULT 0,
    "finishedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "TrainingPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrainingRule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT,
    "days" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TrainingPerson_tenantId_userId_idx" ON "TrainingPerson"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "TrainingPerson_courseId_userId_key" ON "TrainingPerson"("courseId", "userId");

-- CreateIndex
CREATE INDEX "TrainingRule_tenantId_courseId_idx" ON "TrainingRule"("tenantId", "courseId");

-- AddForeignKey
ALTER TABLE "TrainingPerson" ADD CONSTRAINT "TrainingPerson_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrainingRule" ADD CONSTRAINT "TrainingRule_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['TrainingPerson','TrainingRule']) AS t;

-- A service of its own on the licence. Whoever has the course builder today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.training' FROM "PlanFeature" WHERE "featureKey" = 'svc.courses'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.training', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.courses'
ON CONFLICT DO NOTHING;
