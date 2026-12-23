-- Push notifications for the phone app: the owner's Firebase project wakes a phone, which then reads what is new from UBOS.
ALTER TABLE "Device" ADD COLUMN "pushToken" TEXT;
CREATE INDEX "Device_pushToken_idx" ON "Device"("pushToken") WHERE "pushToken" IS NOT NULL;
ALTER TABLE "Notification" ADD COLUMN "pushedAt" TIMESTAMP(3);
CREATE INDEX "Notification_unpushed_idx" ON "Notification"("createdAt") WHERE "pushedAt" IS NULL;
ALTER TABLE "DialRequest" ADD COLUMN "pushedAt" TIMESTAMP(3);
CREATE INDEX "DialRequest_unpushed_idx" ON "DialRequest"("createdAt") WHERE "pushedAt" IS NULL;

CREATE TABLE "PlatformPushAccount" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "projectId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "apiKey" TEXT NOT NULL,
  "serviceAccountEnc" TEXT NOT NULL,
  "apiBase" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "lastSentAt" TIMESTAMP(3),
  "lastError" TEXT,
  "lastErrorAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformPushAccount_pkey" PRIMARY KEY ("id")
);
-- Owner only: the customer side can never read or write it.
ALTER TABLE "PlatformPushAccount" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "PlatformPushAccount" FROM ubos_app;
