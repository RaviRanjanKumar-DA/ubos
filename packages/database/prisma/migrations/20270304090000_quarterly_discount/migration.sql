-- The owner sets a discount for paying quarterly, next to the one for paying yearly. 0 = as before.
ALTER TABLE "PlatformProduct" ADD COLUMN "quarterlyDiscountPct" INTEGER NOT NULL DEFAULT 0;
