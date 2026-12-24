-- Credit and debit notes (8.2). Existing invoices keep every figure; the new columns start at zero.
ALTER TABLE "BillingProfile" ADD COLUMN "creditPrefix" TEXT NOT NULL DEFAULT 'CN', ADD COLUMN "debitPrefix" TEXT NOT NULL DEFAULT 'DN';

ALTER TABLE "Invoice" ADD COLUMN "creditedPaise" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "debitedPaise" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "refundedPaise" INTEGER NOT NULL DEFAULT 0;
-- Worked out by the database, so it can never disagree with the rest. Below zero = owed back to the customer.
ALTER TABLE "Invoice" ADD COLUMN "duePaise" INTEGER NOT NULL GENERATED ALWAYS AS ("totalPaise" - "paidPaise" - "creditedPaise" + "debitedPaise" + "refundedPaise") STORED;

CREATE TABLE "CreditNote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'credit',
    "number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "withGst" BOOLEAN NOT NULL DEFAULT true,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "roundOffPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,
    "refundPaise" INTEGER NOT NULL DEFAULT 0,
    "refundMode" TEXT,
    "refundReference" TEXT,
    "refundedAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditNote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CreditNoteItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT NOT NULL,
    "hsnSac" TEXT,
    "qty" INTEGER,
    "gstBp" INTEGER NOT NULL DEFAULT 0,
    "taxablePaise" INTEGER NOT NULL,
    "cgstPaise" INTEGER NOT NULL,
    "sgstPaise" INTEGER NOT NULL,
    "igstPaise" INTEGER NOT NULL,
    "totalPaise" INTEGER NOT NULL,

    CONSTRAINT "CreditNoteItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CreditNote_tenantId_number_key" ON "CreditNote"("tenantId", "number");
CREATE INDEX "CreditNote_tenantId_invoiceId_idx" ON "CreditNote"("tenantId", "invoiceId");
CREATE INDEX "CreditNote_tenantId_workspaceId_issuedAt_idx" ON "CreditNote"("tenantId", "workspaceId", "issuedAt");
CREATE INDEX "CreditNoteItem_tenantId_creditNoteId_idx" ON "CreditNoteItem"("tenantId", "creditNoteId");
ALTER TABLE "CreditNote" ADD CONSTRAINT "CreditNote_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CreditNoteItem" ADD CONSTRAINT "CreditNoteItem_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "CreditNote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['CreditNote','CreditNoteItem']) AS t;
