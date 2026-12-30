-- 8.37 Bulk calling: new and existing customers, sticky, shared and temporary callers, automatic cloud calls.
-- Campaigns that exist keep working as before (new customers, own leads only).
ALTER TABLE "CallCampaign" ADD COLUMN "audience" TEXT NOT NULL DEFAULT 'new',
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'sales',
ADD COLUMN "assignMode" TEXT NOT NULL DEFAULT 'access',
ADD COLUMN "stickyBy" TEXT NOT NULL DEFAULT 'owner',
ADD COLUMN "stickyWaitMin" INTEGER,
ADD COLUMN "tempAgentIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "tempUntil" TIMESTAMP(3),
ADD COLUMN "wrapSec" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "CallCampaignItem" ADD COLUMN "stickyAgentId" TEXT,
ADD COLUMN "closedReason" TEXT;
CREATE INDEX "CallCampaignItem_tenantId_stickyAgentId_idx" ON "CallCampaignItem"("tenantId", "stickyAgentId");
CREATE INDEX "CallCampaignItem_tenantId_leadId_idx" ON "CallCampaignItem"("tenantId", "leadId");

-- A service of its own on the licence. Whoever has Follow-ups & Calling today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.bulkcalls' FROM "PlanFeature" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.bulkcalls', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'module.followups'
ON CONFLICT DO NOTHING;
