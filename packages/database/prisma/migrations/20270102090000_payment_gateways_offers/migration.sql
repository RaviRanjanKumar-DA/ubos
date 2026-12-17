-- Online payment for UBOS licences: gateway accounts managed in the Platform Console (Razorpay today, another gateway
-- later without code changes to orders), special offers / discount codes, and renewal orders.
CREATE TABLE "PlatformGateway" (
  "provider" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'live',
  "keyId" TEXT NOT NULL,
  "secretEnc" TEXT NOT NULL,
  "webhookSecretEnc" TEXT,
  "apiBase" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformGateway_pkey" PRIMARY KEY ("provider")
);
ALTER TABLE "PlatformGateway" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformGateway" FROM ubos_app;

CREATE TABLE "PlatformOffer" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "value" INTEGER NOT NULL,
  "productCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "cycles" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "tenantId" TEXT,
  "autoApply" BOOLEAN NOT NULL DEFAULT false,
  "minUsers" INTEGER,
  "validUntil" TIMESTAMP(3),
  "maxUses" INTEGER,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformOffer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlatformOffer_code_key" ON "PlatformOffer"("code");
CREATE INDEX "PlatformOffer_tenantId_idx" ON "PlatformOffer"("tenantId");
ALTER TABLE "PlatformOffer" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformOffer" FROM ubos_app;

ALTER TABLE "PlatformSetting" ADD COLUMN "paymentProvider" TEXT;
ALTER TABLE "TenantOrder" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'buy', ADD COLUMN "gateway" TEXT, ADD COLUMN "discountPaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "offerId" TEXT, ADD COLUMN "offerCode" TEXT;
ALTER TABLE "PlatformInvoice" ADD COLUMN "discountPaise" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "discountLabel" TEXT;

-- A Razorpay account already saved in Settings keeps working: it moves into PlatformGateway and becomes the gateway in use.
INSERT INTO "PlatformGateway" ("provider", "mode", "keyId", "secretEnc", "webhookSecretEnc", "apiBase")
SELECT 'razorpay', CASE WHEN "razorpayKeyId" LIKE 'rzp_test_%' THEN 'test' ELSE 'live' END, "razorpayKeyId", "razorpaySecretEnc", "razorpayWebhookSecretEnc", "razorpayApiBase"
FROM "PlatformSetting" WHERE "id" = 'default' AND "razorpayKeyId" IS NOT NULL AND "razorpaySecretEnc" IS NOT NULL;
UPDATE "PlatformSetting" SET "paymentProvider" = 'razorpay' WHERE "id" = 'default' AND "razorpayKeyId" IS NOT NULL AND "razorpaySecretEnc" IS NOT NULL;
UPDATE "TenantOrder" SET "gateway" = 'razorpay' WHERE "paymentLinkId" IS NOT NULL;
