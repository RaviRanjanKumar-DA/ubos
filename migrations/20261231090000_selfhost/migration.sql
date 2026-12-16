-- 7.7 Self-hosted package: licence signing key and issued licences (platform tables).
CREATE TABLE "LicenceSigningKey" (
  "id" TEXT NOT NULL,
  "publicKey" TEXT NOT NULL,
  "privateKeyEnc" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LicenceSigningKey_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SelfHostLicence" (
  "id" TEXT NOT NULL,
  "customer" TEXT NOT NULL,
  "email" TEXT,
  "note" TEXT,
  "maxOrgs" INTEGER NOT NULL,
  "maxUsers" INTEGER NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "keyId" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "issuedById" TEXT NOT NULL,
  CONSTRAINT "SelfHostLicence_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SelfHostLicence_expiresAt_idx" ON "SelfHostLicence"("expiresAt");

-- Platform-only: row-level security on with no policy, so the tenant role never reads them.
ALTER TABLE "LicenceSigningKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SelfHostLicence" ENABLE ROW LEVEL SECURITY;
