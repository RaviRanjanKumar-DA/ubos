-- Support calls (Help desk): the ticket a call is about, and what a person said about it (null = nobody said).
ALTER TABLE "Call" ADD COLUMN "ticketId" TEXT, ADD COLUMN "support" BOOLEAN;

-- CreateIndex
CREATE INDEX "Call_tenantId_ticketId_idx" ON "Call"("tenantId", "ticketId");
