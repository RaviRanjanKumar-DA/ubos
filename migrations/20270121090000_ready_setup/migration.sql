-- Ready setup by business type (8.10): menu pages a business line puts away. Empty = the full menu, as before.
ALTER TABLE "Workspace" ADD COLUMN "menuHidden" TEXT[] DEFAULT ARRAY[]::TEXT[];
