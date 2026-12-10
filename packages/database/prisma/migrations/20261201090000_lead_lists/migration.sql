-- Slice 5.3: lead lists (static) and segments (smart lists = saved filters that update themselves).
CREATE TABLE "LeadList" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "workspaceId" TEXT, "name" TEXT NOT NULL, "description" TEXT, "kind" TEXT NOT NULL,
  "query" JSONB NOT NULL DEFAULT '{}', "ownerId" TEXT NOT NULL, "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "LeadList_pkey" PRIMARY KEY ("id"));
CREATE INDEX "LeadList_tenantId_workspaceId_isArchived_idx" ON "LeadList"("tenantId", "workspaceId", "isArchived");
CREATE TABLE "LeadListMember" ("id" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "listId" TEXT NOT NULL, "leadId" TEXT NOT NULL, "addedById" TEXT, "via" TEXT NOT NULL DEFAULT 'manual',
  "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "LeadListMember_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "LeadListMember_listId_leadId_key" ON "LeadListMember"("listId", "leadId");
CREATE INDEX "LeadListMember_tenantId_leadId_idx" ON "LeadListMember"("tenantId", "leadId");
ALTER TABLE "LeadListMember" ADD CONSTRAINT "LeadListMember_listId_fkey" FOREIGN KEY ("listId") REFERENCES "LeadList"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadListMember" ADD CONSTRAINT "LeadListMember_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['LeadList', 'LeadListMember']) AS t;
