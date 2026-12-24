-- 8.18: an invoice may stand without a lead.
ALTER TABLE "Invoice" ALTER COLUMN "leadId" DROP NOT NULL;

ALTER TABLE "Customer" ADD COLUMN "isWalkIn" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Invoice_tenantId_customerId_idx" ON "Invoice"("tenantId", "customerId");

-- NOT VALID: checked for new bills only, so an old row can never stop this update.
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;

-- One walk-in record for each organization.
CREATE UNIQUE INDEX "Customer_walkIn_key" ON "Customer"("tenantId") WHERE "isWalkIn";
