-- The books (8.34): own accounts, entries by hand, bank statements and closed years. Adds tables only.
-- CreateTable
CREATE TABLE "BooksSetting" (
    "tenantId" TEXT NOT NULL,
    "startsOn" TEXT NOT NULL,
    "modes" JSONB NOT NULL DEFAULT '{}',
    "categories" JSONB NOT NULL DEFAULT '{}',
    "payroll" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BooksSetting_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "BooksAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "group" TEXT NOT NULL,
    "last4" TEXT,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BooksAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BooksEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "stockPaise" BIGINT,
    "note" TEXT NOT NULL,
    "bankLineId" TEXT,
    "isVoided" BOOLEAN NOT NULL DEFAULT false,
    "voidReason" TEXT,
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BooksEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BooksClose" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "closesOn" TEXT NOT NULL,
    "balances" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,

    CONSTRAINT "BooksClose_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "ref" TEXT,
    "paise" BIGINT NOT NULL,
    "balancePaise" BIGINT,
    "lineKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankMatch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "legKey" TEXT NOT NULL,
    "postingKey" TEXT NOT NULL,
    "paise" BIGINT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankMatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BooksAccount_tenantId_name_key" ON "BooksAccount"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "BooksEntry_bankLineId_key" ON "BooksEntry"("bankLineId");

-- CreateIndex
CREATE INDEX "BooksEntry_tenantId_day_idx" ON "BooksEntry"("tenantId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "BooksEntry_tenantId_number_key" ON "BooksEntry"("tenantId", "number");

-- CreateIndex
CREATE INDEX "BooksClose_tenantId_closesOn_idx" ON "BooksClose"("tenantId", "closesOn");

-- CreateIndex
CREATE INDEX "BankLine_tenantId_account_status_day_idx" ON "BankLine"("tenantId", "account", "status", "day");

-- CreateIndex
CREATE UNIQUE INDEX "BankLine_tenantId_account_lineKey_key" ON "BankLine"("tenantId", "account", "lineKey");

-- CreateIndex
CREATE INDEX "BankMatch_tenantId_lineId_idx" ON "BankMatch"("tenantId", "lineId");

-- CreateIndex
CREATE UNIQUE INDEX "BankMatch_tenantId_legKey_key" ON "BankMatch"("tenantId", "legKey");

-- AddForeignKey
ALTER TABLE "BankMatch" ADD CONSTRAINT "BankMatch_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "BankLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "BooksAccount" ADD CONSTRAINT "BooksAccount_group_check" CHECK ("group" <> '');
ALTER TABLE "BooksEntry" ADD CONSTRAINT "BooksEntry_kind_check" CHECK ("kind" IN ('in', 'out', 'move', 'journal', 'stock', 'opening'));
ALTER TABLE "BankLine" ADD CONSTRAINT "BankLine_status_check" CHECK ("status" IN ('open', 'done', 'ignored'));
-- One closing per year, unless it was opened again.
CREATE UNIQUE INDEX "BooksClose_one_open" ON "BooksClose"("tenantId", "closesOn") WHERE "reopenedAt" IS NULL;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['BooksSetting', 'BooksAccount', 'BooksEntry', 'BooksClose', 'BankLine', 'BankMatch']) AS t;

-- A service of its own on the licence. Whoever has profit and loss today gets it.
INSERT INTO "PlanFeature" ("planId", "featureKey")
SELECT "planId", 'svc.books' FROM "PlanFeature" WHERE "featureKey" = 'svc.pnl'
ON CONFLICT DO NOTHING;
INSERT INTO "TenantEntitlement" ("tenantId", "featureKey", "enabled")
SELECT "tenantId", 'svc.books', "enabled" FROM "TenantEntitlement" WHERE "featureKey" = 'svc.pnl'
ON CONFLICT DO NOTHING;
