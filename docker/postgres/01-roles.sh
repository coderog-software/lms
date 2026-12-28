#!/bin/sh
# Runs once, when the database volume is first created.
set -eu
psql -v ON_ERROR_STOP=1 -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" \
  --username "$POSTGRES_USER" --dbname postgres <<'SQL'
-- Owns the tables and runs migrations. Not a superuser, so row-level security applies to it.
CREATE ROLE coderog_owner LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'owner_password';
-- Used by the running application. Owns nothing.
CREATE ROLE coderog_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_password';
CREATE DATABASE coderog OWNER coderog_owner;
REVOKE ALL ON DATABASE coderog FROM PUBLIC;
GRANT CONNECT ON DATABASE coderog TO coderog_app;
\connect coderog
ALTER SCHEMA public OWNER TO coderog_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO coderog_app;
SQL
