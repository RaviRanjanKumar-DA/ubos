-- The PF wage ceiling went from ₹15,000 to ₹25,000 on 17 September 2026 (S.O. 5109(E)). Organizations that still have
-- the old legal amount move to the new one; an amount someone chose themselves stays. Saved payslips do not change.
ALTER TABLE "PayrollSetting" ALTER COLUMN "pfWageCeilingPaise" SET DEFAULT 2500000;
UPDATE "PayrollSetting" SET "pfWageCeilingPaise" = 2500000 WHERE "pfWageCeilingPaise" = 1500000;
