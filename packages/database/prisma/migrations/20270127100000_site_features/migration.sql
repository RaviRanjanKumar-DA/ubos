-- Which features the public website lists: the owner's choices by feature id. Empty = the website's own list.
ALTER TABLE "PlatformSetting" ADD COLUMN "siteFeatures" JSONB;
