-- Slice 5.14: spreadsheet (grid) view. Saved views can be grids of leads or customers, with their layout.
ALTER TABLE "SavedView" ADD COLUMN "entity" TEXT NOT NULL DEFAULT 'lead';
ALTER TABLE "SavedView" ADD COLUMN "grid" JSONB;
