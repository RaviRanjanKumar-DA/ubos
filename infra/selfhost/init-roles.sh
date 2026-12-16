#!/bin/bash
# Runs once, when the database volume is created: the two runtime roles UBOS uses.
# ubos_app is filtered by organization (row-level security); ubos_platform (Platform Console) sees everything.
set -euo pipefail
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_pw="$APP_DB_PASSWORD" -v plat_pw="$PLATFORM_DB_PASSWORD" <<'SQL'
CREATE ROLE ubos_app LOGIN PASSWORD :'app_pw';
CREATE ROLE ubos_platform LOGIN PASSWORD :'plat_pw' BYPASSRLS;
SQL
