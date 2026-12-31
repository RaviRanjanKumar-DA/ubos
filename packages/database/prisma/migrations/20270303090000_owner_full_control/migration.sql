-- The owner sets connection keys and the website's own texts in the Platform Console. Empty = as before.
CREATE TABLE "PlatformServerSetting" (
  "id" TEXT NOT NULL,
  "valueEnc" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformServerSetting_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "PlatformServerSetting" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformServerSetting" FROM ubos_app;

ALTER TABLE "PlatformSetting" ADD COLUMN "siteTexts" JSONB;
