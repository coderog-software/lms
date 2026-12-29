#!/usr/bin/env bash
# Follows docs/recovery.md with a real installation: starts an older version, upgrades it, damages it
# and brings everything back. Needs the git history. Removes its containers and data at the end.
#   docker/test-recovery.sh <commit or tag of the older version>
# OLD_IMAGE and NEW_IMAGE can name images that are built already.
set -euo pipefail
cd "$(dirname "$0")/.."
old_version=$1
work=$(mktemp -d)
new=$work/new old=$work/old
export COMPOSE_PROJECT_NAME=coderog-recovery HTTP_PORT=${HTTP_PORT:-3900} TENANCY_MODE=multi
export PUBLIC_URL=http://localhost:$HTTP_PORT DEMO_PASSWORD='correct horse battery'
site=http://127.0.0.1:$HTTP_PORT
step() { echo; echo "== $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

repository=$PWD
# Shows what a command said only when it fails.
quiet() { "$@" >"$work/log" 2>&1 </dev/null || { cat "$work/log" >&2; return 1; }; }

finish() {
  (cd "$new" 2>/dev/null && docker compose down -v --remove-orphans >/dev/null 2>&1) || true
  cd "$repository"
  git worktree remove --force "$old" 2>/dev/null || true
  rm -rf "$work"
}
trap finish EXIT

# The state to test, with files that git does not know yet but without ones that it ignores.
mkdir "$new"
git ls-files --cached --others --exclude-standard -z | tar --null -T - -cf - | tar -C "$new" -xf -
git worktree add --quiet --detach "$old" "$old_version"

image() { # $1: folder, $2: an image that exists already
  if [ -n "$2" ]; then docker tag "$2" coderog-lms; else docker build -q -t coderog-lms "$1" >/dev/null; fi
}
sql() { docker compose exec -T db psql -qAtv ON_ERROR_STOP=1 -U postgres -d coderog "$@" < /dev/null; }
api() { # $1: method, $2: path, then more for curl
  local method=$1 path=$2
  shift 2
  curl -sS --fail-with-body -b "$work/cookies" -c "$work/cookies" -X "$method" \
    -H 'Host: nimali.localhost' "$site/api/v1$path" "$@"
}
sign_in() {
  api POST /auth/login -H 'content-type: application/json' \
    -d "{\"identifier\":\"owner\",\"password\":\"$DEMO_PASSWORD\"}" >/dev/null
}
field() { python3 -c "import json,sys; print(json.load(sys.stdin)['$1'])"; }
counts() { sql -c "SELECT string_agg(n || '', ' ') FROM (SELECT count(*) n FROM users UNION ALL
  SELECT count(*) FROM submissions UNION ALL SELECT count(*) FROM invoices UNION ALL
  SELECT count(*) FROM course_teachers UNION ALL SELECT count(*) FROM files) s"; }
# Rights and structure, to see that a restored database is not weaker than a new one.
shape() {
  docker compose exec -T db pg_dump -U postgres --schema-only coderog < /dev/null | grep -vE '^\\(un)?restrict '
  sql -c "SELECT datacl FROM pg_database WHERE datname = 'coderog'"
}

step "Start $old_version"
cd "$old"
./setup.sh >/dev/null
image "$old" "${OLD_IMAGE:-}"
quiet docker compose up -d --wait
quiet docker compose run --rm -T migrate node dist/cli/main.js demo:seed
sign_in
lesson=$(sql -c "SELECT id FROM lessons WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'nimali') LIMIT 1")
printf '%%PDF-1.4\n%s\n' "$(seq 20000)" > "$work/notes.pdf"
file=$(api POST "/lessons/$lesson/files" -H 'content-type: application/json' \
  -d "{\"name\":\"notes.pdf\",\"size\":$(wc -c < "$work/notes.pdf")}" | field id)
api PUT "/files/$file/content" -H 'content-type: application/octet-stream' --data-binary "@$work/notes.pdf"
api POST "/files/$file/complete" >/dev/null
same_file() { api GET "/files/$file/content" -L | cmp - "$work/notes.pdf" || fail 'The file is not the same'; }
same_file
# The worker writes the invoices of the fees. Later numbers must not change by themselves.
sql -c "SELECT queue_due_billing('main')" >/dev/null
for _ in $(seq 60); do
  [ "$(sql -c "SELECT (SELECT count(*) FROM invoices) > 0 AND (SELECT count(*) FROM jobs) = 0")" = t ] && break
  sleep 1
done
before=$(counts)
echo "People, work, invoices, teachers, files: $before"

step 'Upgrade'
cd "$new"
cp "$old/.env" .env
./setup.sh
old_backup=$(./backup.sh | sed -n 's/^Saved \(.*\) (.*/\1/p')
./restore.sh --check
image "$new" "${NEW_IMAGE:-}"
quiet docker compose up -d --wait
[ "$(counts)" = "$before" ] || fail 'The upgrade changed the data'
sign_in
same_file
shape > "$work/shape"

step 'Back up with a password, then lose everything'
echo "BACKUP_PASSWORD=secret$RANDOM$RANDOM" >> .env
password=$(sed -n 's/^BACKUP_PASSWORD=//p' .env | tail -n 1)
./backup.sh
backup=$(find backups -mindepth 1 -maxdepth 1 -name '2*' | sort | tail -n 1)
! grep -q . "$backup/env" 2>/dev/null || fail '.env was saved without encryption'
quiet docker compose down -v
# A new server has only the backup and the password.
rm .env
gpg --batch --quiet --pinentry-mode loopback --passphrase-file <(printf '%s' "$password") \
  -d "$backup/env.gpg" > .env
quiet ./restore.sh "$backup" --yes
[ "$(counts)" = "$before" ] || fail 'The restored data differs'
shape | diff "$work/shape" - || fail 'The restored database has other rights or tables'
sign_in
same_file

step 'Put back the backup of the older version'
sql -c 'DELETE FROM course_teachers'
[ "$(counts)" != "$before" ] || fail 'Nothing was deleted, so this shows nothing'
docker compose exec -T worker sh -c 'rm -r /data/files/*' </dev/null
quiet ./restore.sh "$old_backup" --yes
[ "$(counts)" = "$before" ] || fail 'The restored data differs'
shape | diff "$work/shape" - || fail 'The restored database has other rights or tables'
sign_in
same_file

step 'Refuse what cannot work'
now=$(counts)
cp -R "$old_backup" "$work/damaged"
dd if=/dev/zero of="$work/damaged/database.dump" bs=1 seek=5000 count=100 conv=notrunc 2>/dev/null
! ./restore.sh "$work/damaged" --yes 2>"$work/said" >/dev/null || fail 'A damaged backup was accepted'
grep -q 'damaged' "$work/said" || fail "$(cat "$work/said")"
# Damage that the checksums do not show, such as a full disk during the restore.
(cd "$work/damaged" && sha256sum database.dump files.tar.gz app-key.sha256 > SHA256SUMS)
! ./restore.sh "$work/damaged" --yes >/dev/null 2>&1 || fail 'A broken database was accepted'
[ "$(counts)" = "$now" ] || fail 'A failed restore changed the data'
sign_in
cp .env "$work/env"
sed 's/^APP_KEY=.*/APP_KEY=0000/' "$work/env" > .env
! ./restore.sh "$old_backup" --yes 2>"$work/said" >/dev/null || fail 'Another APP_KEY was accepted'
grep -q 'APP_KEY' "$work/said" || fail "$(cat "$work/said")"
cp "$work/env" .env

step 'Keep only the newest'
echo 'BACKUP_KEEP=2' >> .env
mkdir backups/keep-me
./backup.sh >/dev/null
[ "$(find backups -mindepth 1 -maxdepth 1 -name '2*Z' | wc -l)" = 2 ] || fail 'Old backups were kept'
[ -d backups/keep-me ] || fail 'Something else was deleted'
./restore.sh --check
echo
echo 'Everything came back.'
