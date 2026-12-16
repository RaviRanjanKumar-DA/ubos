-- Owner panel: company profile and bank details on UBOS invoices, the Platform Owner's daily licence-expiry email,
-- and owner-only contact/notes per customer organization (kept out of the app role's reach).
ALTER TABLE "PlatformSetting" ADD COLUMN "sellerTradeName" TEXT, ADD COLUMN "sellerPhone" TEXT, ADD COLUMN "sellerWebsite" TEXT, ADD COLUMN "sellerPan" TEXT, ADD COLUMN "sellerCin" TEXT,
  ADD COLUMN "bankName" TEXT, ADD COLUMN "bankAccountName" TEXT, ADD COLUMN "bankAccountNumber" TEXT, ADD COLUMN "bankIfsc" TEXT, ADD COLUMN "upiId" TEXT, ADD COLUMN "invoiceTerms" TEXT,
  ADD COLUMN "ownerDigestEnabled" BOOLEAN NOT NULL DEFAULT true, ADD COLUMN "ownerDigestDays" INTEGER NOT NULL DEFAULT 30, ADD COLUMN "ownerDigestLastDay" TEXT;

CREATE TABLE "TenantAccount" (
  "tenantId" TEXT NOT NULL,
  "contactName" TEXT,
  "contactEmail" TEXT,
  "contactPhone" TEXT,
  "notes" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TenantAccount_pkey" PRIMARY KEY ("tenantId")
);
ALTER TABLE "TenantAccount" ADD CONSTRAINT "TenantAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
REVOKE ALL ON "TenantAccount" FROM ubos_app;
