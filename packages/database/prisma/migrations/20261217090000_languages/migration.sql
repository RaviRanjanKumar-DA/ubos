-- Slice 6.2: languages. Screen language per person (null = organization default), organization default, and a
-- customer's preferred language for messages.
ALTER TABLE "Tenant" ADD COLUMN "defaultLanguage" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "User" ADD COLUMN "language" TEXT;
ALTER TABLE "Customer" ADD COLUMN "language" TEXT;
