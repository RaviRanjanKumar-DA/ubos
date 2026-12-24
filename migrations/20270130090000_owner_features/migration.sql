-- 8.19: the platform owner's side of the new features.
ALTER TABLE "PlatformSetting" ADD COLUMN "videoLimitGb" INTEGER;
ALTER TABLE "Tenant" ADD COLUMN "videoLimitGb" INTEGER;

-- Every new feature becomes a service of its own that can be switched off per licence. Whoever could use it before keeps
-- it: plans and organizations get the service with the same switch as the module or service it came with.
CREATE TEMP TABLE new_service (parent TEXT, svc TEXT);
INSERT INTO new_service VALUES
  ('module.marketing', 'svc.website'),
  ('module.support', 'svc.surveys'),
  ('svc.invoices', 'svc.memberships'),
  ('svc.invoices', 'svc.checkout'),
  ('svc.invoices', 'svc.loyalty'),
  ('module.events', 'svc.courses'),
  ('module.events', 'svc.class_videos'),
  ('module.events', 'svc.tests'),
  ('module.events', 'svc.batches'),
  ('module.events', 'svc.certificates'),
  ('module.partners', 'svc.affiliates');

INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT pf."planId", n.svc FROM "PlanFeature" pf JOIN new_service n ON n.parent = pf."featureKey"
ON CONFLICT DO NOTHING;

INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT te."tenantId", n.svc, te."enabled" FROM "TenantEntitlement" te JOIN new_service n ON n.parent = te."featureKey"
ON CONFLICT DO NOTHING;

DROP TABLE new_service;
