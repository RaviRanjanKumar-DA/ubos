-- Services inside a module (Dec 2026): the Platform Owner can switch one service off for a customer (e.g. HR without
-- payroll) while the module stays on. Each service is its own plan feature. Every plan and every organization that has
-- a module today gets its services, so nobody loses anything.
CREATE TEMP TABLE svc_parent (parent TEXT, svc TEXT);
INSERT INTO svc_parent VALUES
  ('module.crm', 'svc.orders'),
  ('module.crm', 'svc.contracts'),
  ('module.crm', 'svc.processes'),
  ('module.crm', 'svc.incentives'),
  ('module.crm', 'svc.access'),
  ('module.crm', 'svc.custom_modules'),
  ('module.finance', 'svc.invoices'),
  ('module.finance', 'svc.expenses'),
  ('module.finance', 'svc.pnl'),
  ('module.finance', 'svc.accounting'),
  ('module.hrms', 'svc.hr_employees'),
  ('module.hrms', 'svc.hr_attendance'),
  ('module.hrms', 'svc.hr_payroll'),
  ('module.hrms', 'svc.hr_assets'),
  ('module.projects', 'svc.timesheets'),
  ('module.ai', 'svc.ai_assistant'),
  ('module.ai', 'svc.ai_agents');

INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT pf."planId", sp.svc FROM "PlanFeature" pf JOIN svc_parent sp ON sp.parent = pf."featureKey"
ON CONFLICT DO NOTHING;

-- Organizations with their own module switches: a service follows its module's switch.
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT te."tenantId", sp.svc, te."enabled" FROM "TenantEntitlement" te JOIN svc_parent sp ON sp.parent = te."featureKey"
ON CONFLICT DO NOTHING;

DROP TABLE svc_parent;
