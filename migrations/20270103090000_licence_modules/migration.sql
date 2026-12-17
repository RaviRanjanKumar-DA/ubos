-- Sellable modules (Dec 2026): calling, marketing, inventory, projects, field sales, events, partners and AI used to be
-- part of "module.crm". They are now their own plan features so the Platform Owner can sell licences with only some
-- modules. Every plan that had the CRM gets the new features, so no customer loses anything they have today.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT pf."planId", k.key
FROM "PlanFeature" pf
CROSS JOIN (VALUES ('module.followups'), ('module.marketing'), ('module.inventory'), ('module.projects'),
                   ('module.field'), ('module.events'), ('module.partners'), ('module.ai')) AS k(key)
WHERE pf."featureKey" = 'module.crm'
ON CONFLICT DO NOTHING;

-- An organization switched off the CRM by hand loses the split-out parts too.
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT te."tenantId", k.key, false
FROM "TenantEntitlement" te
CROSS JOIN (VALUES ('module.followups'), ('module.marketing'), ('module.inventory'), ('module.projects'),
                   ('module.field'), ('module.events'), ('module.partners'), ('module.ai')) AS k(key)
WHERE te."featureKey" = 'module.crm' AND te."enabled" = false
ON CONFLICT DO NOTHING;

-- Owner's price list per module (paise per user per month, by module key). Only the Platform Console changes it.
-- Combo discount steps for customers who take several modules, e.g. [{"minModules":4,"discountPct":12}].
ALTER TABLE "PlatformSetting" ADD COLUMN "modulePrices" JSONB, ADD COLUMN "moduleTiers" JSONB;
