-- The tenant role (ubos_app) loses the tables it never uses: sign-in requests of AI assistants, key changes, and the
-- list of migrations. Only the platform role works with them, so a fault in tenant code cannot reach them either.
-- No saved data changes.
REVOKE ALL ON "OAuthClient", "OAuthRequest", "KeyRotation" FROM ubos_app;
DO $$
BEGIN
  IF to_regclass('"_prisma_migrations"') IS NOT NULL THEN
    REVOKE ALL ON "_prisma_migrations" FROM ubos_app;
    REVOKE INSERT, UPDATE, DELETE ON "_prisma_migrations" FROM ubos_platform;
  END IF;
END $$;
