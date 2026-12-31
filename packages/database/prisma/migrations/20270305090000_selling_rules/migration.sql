-- The owner's selling rules: how a customer may add users, and whether the website first shows prices with GST.
ALTER TABLE "PlatformSetting" ADD COLUMN "addUsersMode" TEXT NOT NULL DEFAULT 'both', ADD COLUMN "showPricesWithGst" BOOLEAN NOT NULL DEFAULT false;
