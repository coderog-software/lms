#!/bin/sh
# Creates the role for platform administration, or updates its password. Safe to run again.
set -eu
psql -v ON_ERROR_STOP=1 -v password="$PLATFORM_PASSWORD" \
  --username "${POSTGRES_USER:-postgres}" --dbname coderog <<'SQL'
SELECT 'CREATE ROLE coderog_platform LOGIN NOSUPERUSER NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'coderog_platform') \gexec
ALTER ROLE coderog_platform PASSWORD :'password';
GRANT CONNECT ON DATABASE coderog TO coderog_platform;
GRANT USAGE ON SCHEMA public TO coderog_platform;
SQL
