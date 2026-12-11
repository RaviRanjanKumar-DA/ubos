-- Slice 6.8: connect AI assistants (Claude, ChatGPT and other MCP clients). UBOS is an MCP server and an OAuth 2.1
-- authorization server: assistants register (or use a client metadata URL), the person signs in to UBOS and approves,
-- and the assistant then acts with that person's own permissions. Tokens are stored only as hashes.
CREATE TABLE "OAuthClient" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "clientId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "redirectUris" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "kind" TEXT NOT NULL DEFAULT 'dcr',
  "uri" TEXT,
  "ip" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "fetchedAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "OAuthClient_clientId_key" ON "OAuthClient"("clientId");

CREATE TABLE "OAuthRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "clientId" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "state" TEXT,
  "codeChallenge" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "resource" TEXT NOT NULL,
  "tenantSlug" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "OAuthRequest_expiresAt_idx" ON "OAuthRequest"("expiresAt");

CREATE TABLE "OAuthCode" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "codeChallenge" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "resource" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "grantId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "OAuthCode_codeHash_key" ON "OAuthCode"("codeHash");
CREATE INDEX "OAuthCode_tenantId_idx" ON "OAuthCode"("tenantId");

CREATE TABLE "McpGrant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "clientName" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "resource" TEXT NOT NULL,
  "accessHash" TEXT NOT NULL,
  "accessExpiresAt" TIMESTAMP(3) NOT NULL,
  "refreshHash" TEXT NOT NULL,
  "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
  "prevRefreshHash" TEXT,
  "ip" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  "calls" INTEGER NOT NULL DEFAULT 0,
  "revokedAt" TIMESTAMP(3),
  "revokedReason" TEXT
);
CREATE UNIQUE INDEX "McpGrant_accessHash_key" ON "McpGrant"("accessHash");
CREATE UNIQUE INDEX "McpGrant_refreshHash_key" ON "McpGrant"("refreshHash");
CREATE INDEX "McpGrant_prevRefreshHash_idx" ON "McpGrant"("prevRefreshHash");
CREATE INDEX "McpGrant_tenantId_idx" ON "McpGrant"("tenantId");
CREATE INDEX "McpGrant_userId_idx" ON "McpGrant"("userId");

ALTER TABLE "OrganizationSetting" ADD COLUMN "mcpEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "mcpAllowWrite" BOOLEAN NOT NULL DEFAULT true;

SELECT ubos_enable_tenant_rls(t) FROM unnest(ARRAY['OAuthCode', 'McpGrant']) AS t;
