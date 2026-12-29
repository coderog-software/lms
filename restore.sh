#!/usr/bin/env bash
# Tests a backup, or puts it back.
#   ./restore.sh --check [backup]   Restores into a temporary database and looks at the result.
#   ./restore.sh <backup> [--yes]   Replaces the database and adds the files. See docs/recovery.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
fail() { echo "$*" >&2; exit 1; }

check=false yes=false backup=
for argument in "$@"; do
  case $argument in
    --check) check=true ;;
    --yes) yes=true ;;
    -*) fail "Unknown option $argument" ;;
    *) backup=$argument ;;
  esac
done
if [ -z "$backup" ]; then
  $check || fail "Which backup? Such as: ./restore.sh backups/2027-01-31T02-00-00Z"
  backup=$(find "$here/backups" -mindepth 1 -maxdepth 1 -type d -name '2*Z' 2>/dev/null | sort | tail -n 1)
  [ -n "$backup" ] || fail "There is no backup in $here/backups."
fi
[ -f "$backup/SHA256SUMS" ] || fail "$backup is not a backup."
backup=$(cd "$backup" && pwd)
cd "$here"

setting() {
  if [ -n "${!1:-}" ]; then printf '%s' "${!1}"; elif [ -f .env ]; then sed -n "s/^$1=//p" .env | tail -n 1; fi
}
password=$(setting BACKUP_PASSWORD)
# Whether this file is in the backup, and its content.
has() { [ -f "$backup/$1" ] || [ -f "$backup/$1.gpg" ]; }
content() {
  if [ -f "$backup/$1.gpg" ]; then
    gpg --batch --quiet --pinentry-mode loopback --passphrase-file <(printf '%s' "$password") \
      --decrypt "$backup/$1.gpg"
  else
    cat "$backup/$1"
  fi
}

echo "Backup: $backup"
(cd "$backup" && sha256sum --quiet --check SHA256SUMS) || fail "This backup is damaged."
if [ -f "$backup/database.dump.gpg" ]; then
  command -v gpg >/dev/null || fail "This backup is encrypted. Install gpg first."
  [ -n "$password" ] || fail "This backup is encrypted. Set BACKUP_PASSWORD in .env first."
fi

# Makes an empty database with the rights of the first start, and fills it. $1: its name, then the
# command that reaches the database server.
fill() {
  local database=$1
  shift
  "$@" psql -qv ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null <<SQL
CREATE DATABASE $database OWNER coderog_owner;
REVOKE ALL ON DATABASE $database FROM PUBLIC;
GRANT CONNECT ON DATABASE $database TO coderog_app, coderog_platform;
SQL
  content database.dump | "$@" pg_restore -U postgres -d "$database" --exit-on-error
}

if $check; then
  container=coderog-restore-check-$$
  trap 'docker rm -f "$container" >/dev/null 2>&1' EXIT
  docker run -d --name "$container" -e POSTGRES_PASSWORD=check -e OWNER_PASSWORD=check \
    -e APP_PASSWORD=check -e PLATFORM_PASSWORD=check \
    -v "$here/docker/postgres:/docker-entrypoint-initdb.d:ro" postgres:18-alpine >/dev/null
  for _ in $(seq 60); do
    docker exec "$container" pg_isready -q -h 127.0.0.1 -d coderog && break
    sleep 1
  done
  inside=(docker exec -i "$container")
  fill restored "${inside[@]}"
  ask() { "${inside[@]}" psql -qAtv ON_ERROR_STOP=1 -U postgres -d restored "$@"; }
  ask <<'SQL'
SELECT 'Organizations: ' || (SELECT count(*) FROM tenants)
  || E'\nPeople: ' || (SELECT count(*) FROM users)
  || E'\nLast entry in the activity log: '
  || coalesce((SELECT to_char(max(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' FROM audit_logs), 'none');
SQL
  if has files.tar.gz; then
    # Every file that the database knows must be in the archive, in full.
    ask -c 'CREATE UNLOGGED TABLE saved_files (id text, size bigint)'
    content files.tar.gz | "${inside[@]}" tar -tzv |
      awk '$1 ~ /^-/ { n = split($NF, part, "/"); print part[n] "\t" $3 }' |
      ask -c 'COPY saved_files FROM STDIN'
    missing=$(ask -c "SELECT count(*) FROM files LEFT JOIN saved_files saved
      ON saved.id = files.id::text AND saved.size = files.size WHERE files.ready AND saved.id IS NULL")
    echo "Uploaded files: $(ask -c 'SELECT count(*) FROM files WHERE ready')"
    [ "$missing" = 0 ] || fail "$missing of them are missing from the backup or have another size. One or two can be files that somebody deleted during the backup."
  else
    echo "Uploaded files: not in this backup, because they are in S3"
  fi
  echo "This backup can be restored."
  exit
fi

[ -f .env ] || fail "There is no .env. Put back the one of that time first. See docs/recovery.md."
[ "$(printf '%s' "$(setting APP_KEY)" | sha256sum | cut -d ' ' -f 1)" = "$(cat "$backup/app-key.sha256")" ] ||
  fail "APP_KEY in .env is not the one of this backup. Two-factor login and saved accounts of other services would stop working. Put the APP_KEY of that time into .env."
if ! $yes; then
  read -r -p "This replaces everything in the database with the backup. Type yes to go on: " answer
  [ "$answer" = yes ] || fail "Nothing was changed."
fi

docker compose up -d --wait db
inside=(docker compose exec -T db)
admin() { "${inside[@]}" psql -qAtv ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
echo "Restoring. The present data stays in use until this has worked."
admin -c 'DROP DATABASE IF EXISTS coderog_restored WITH (FORCE)'
fill coderog_restored "${inside[@]}"
if has files.tar.gz; then
  content files.tar.gz | docker compose run --rm -T --no-deps worker tar -C /data/files -xz
fi

services=$(docker compose config --services | grep -E '^(app|worker|pooler)$')
# shellcheck disable=SC2086 # One word for each service.
docker compose stop $services
# The present database stays under another name, and only the one of an earlier restore goes.
admin -c 'DROP DATABASE IF EXISTS coderog_before_restore WITH (FORCE)'
admin <<'SQL'
SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname IN ('coderog', 'coderog_restored') \g /dev/null
BEGIN;
ALTER DATABASE coderog RENAME TO coderog_before_restore;
ALTER DATABASE coderog_restored RENAME TO coderog;
COMMIT;
SQL
# Also updates the database, if the backup is from an older version.
docker compose up -d --wait
echo "Done. When everything looks right, free the space of the data from before:
  docker compose exec db dropdb -U postgres coderog_before_restore"
