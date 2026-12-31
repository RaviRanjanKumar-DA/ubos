-- Company details on the public legal pages, written by the owner (Settings → Legal pages). Empty = as before.
ALTER TABLE "PlatformSetting" ADD COLUMN "siteLegal" JSONB;
