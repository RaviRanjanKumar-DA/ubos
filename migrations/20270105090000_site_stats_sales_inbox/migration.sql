-- UBOS's own sales in UBOS: the organization and business line that receives website sign-ups as CRM leads.
ALTER TABLE "PlatformSetting" ADD COLUMN "salesTenantId" TEXT, ADD COLUMN "salesWorkspaceId" TEXT,
  ADD COLUMN "siteSaltDay" TEXT, ADD COLUMN "siteSaltEnc" TEXT;

-- Page views on the UBOS website for the owner panel's visitor stats (no IP, no cookie, daily visitor id).
CREATE TABLE "SiteHit" (
  "id" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "visitor" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "landing" BOOLEAN NOT NULL DEFAULT false,
  "source" TEXT NOT NULL,
  "referrer" TEXT,
  "campaign" TEXT,
  "device" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteHit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SiteHit_day_idx" ON "SiteHit"("day");
CREATE INDEX "SiteHit_at_idx" ON "SiteHit"("at");

-- Platform-only: the tenant app role can never read or write it.
ALTER TABLE "SiteHit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "SiteHit" FROM ubos_app;

-- The lead each website sign-up became in the owner's own organization.
ALTER TABLE "SalesLead" ADD COLUMN "crmLeadId" TEXT;
