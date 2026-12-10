-- Slice 6.6: help centre (public knowledge base pages and a contact form that raises tickets), SLA counted in
-- business hours with holidays, and handing a ticket over to sales as a lead.
CREATE TABLE "SupportSetting" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "businessHoursOnly" BOOLEAN NOT NULL DEFAULT false,
  "hours" JSONB NOT NULL DEFAULT '{"0":[],"1":[[600,1140]],"2":[[600,1140]],"3":[[600,1140]],"4":[[600,1140]],"5":[[600,1140]],"6":[[600,1140]]}',
  "skipHolidays" BOOLEAN NOT NULL DEFAULT true,
  "helpCentre" BOOLEAN NOT NULL DEFAULT false,
  "helpTitle" TEXT,
  "helpIntro" TEXT,
  "ticketForm" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "SupportSetting_workspaceId_key" ON "SupportSetting"("workspaceId");
CREATE INDEX "SupportSetting_tenantId_idx" ON "SupportSetting"("tenantId");

ALTER TABLE "KbArticle" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "views" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "helpfulYes" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "helpfulNo" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Ticket" ADD COLUMN "handoffLeadId" TEXT;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['SupportSetting']) AS t;
