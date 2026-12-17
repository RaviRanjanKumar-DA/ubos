-- Owner-only sales pipeline: people who started a sign-up on the UBOS website, with the sales team's follow-up.
CREATE TABLE "SalesLead" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT,
  "phone" TEXT,
  "company" TEXT,
  "tenantId" TEXT,
  "followStatus" TEXT NOT NULL DEFAULT 'new',
  "note" TEXT,
  "nextFollowUpAt" TIMESTAMP(3),
  "attribution" JSONB,
  "codeRequests" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalesLead_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SalesLead_email_key" ON "SalesLead"("email");
CREATE UNIQUE INDEX "SalesLead_tenantId_key" ON "SalesLead"("tenantId");
CREATE INDEX "SalesLead_lastSeenAt_idx" ON "SalesLead"("lastSeenAt");
ALTER TABLE "SalesLead" ADD CONSTRAINT "SalesLead_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Platform-only: the tenant app role can never read or write it.
ALTER TABLE "SalesLead" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "SalesLead" FROM ubos_app;

-- Everyone who already asked for a sign-up code before this table existed.
INSERT INTO "SalesLead" ("id", "email", "codeRequests", "createdAt", "lastSeenAt", "updatedAt")
SELECT md5(random()::text || clock_timestamp()::text || "email")::uuid::text, "email", COUNT(*)::int, MIN("createdAt"), MAX("createdAt"), MAX("createdAt") FROM "SignupCode" GROUP BY "email"
ON CONFLICT ("email") DO NOTHING;
