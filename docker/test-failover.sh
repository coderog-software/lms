#!/usr/bin/env bash
# Kills the database while students take an exam, lets a standby take over, and then compares every
# answer. Two application servers and a pooler use the database under one name, as with a managed
# database that has a standby. Needs the image coderog-lms and `pnpm install`. Removes everything at the end.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME=coderog-failover TENANCY_MODE=multi CADDYFILE=http.Caddyfile
export HTTP_PORT_PUBLIC=${HTTP_PORT_PUBLIC:-3901} HTTPS_PORT_PUBLIC=${HTTPS_PORT_PUBLIC:-3902}
export DATABASE_HOST=database:5432 POSTGRES_PASSWORD=test OWNER_PASSWORD=owner APP_PASSWORD=app
APP_KEY=$(printf 'ab%.0s' $(seq 32))
export PLATFORM_PASSWORD=platform APP_KEY
export COMPOSE_FILE=compose.yaml:compose.https.yaml:compose.scale.yaml:compose.database.yaml
export PUBLIC_URL=http://localhost:$HTTP_PORT_PUBLIC
network=${COMPOSE_PROJECT_NAME}_default first=coderog-failover-first second=coderog-failover-second
students=${STUDENTS:-1000}

log=$(mktemp)
finish() {
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  docker rm -fv "$first-exam" "$first" "$second" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -f "$log"
}
trap finish EXIT
finish_waiting() { # $1: what for, then a command
  local what=$1
  shift
  for _ in $(seq 60); do "$@" >/dev/null 2>&1 && return; sleep 1; done
  echo "Waited too long for $what" >&2
  cat "$log" >&2
  exit 1
}

echo '== Start a database with a standby that has every change before it counts'
docker network create --label "com.docker.compose.network=default" \
  --label "com.docker.compose.project=$COMPOSE_PROJECT_NAME" "$network" >/dev/null
docker run -d --name "$first" --network "$network" --network-alias database -e POSTGRES_PASSWORD \
  -e OWNER_PASSWORD -e APP_PASSWORD -e PLATFORM_PASSWORD \
  -v "$PWD/docker/postgres:/docker-entrypoint-initdb.d:ro" postgres:18-alpine >/dev/null
finish_waiting 'the database' docker exec "$first" pg_isready -h 127.0.0.1 -d coderog
docker exec -i "$first" sh -euc '
  echo "host replication replicator all scram-sha-256" >> "$PGDATA/pg_hba.conf"
  psql -qU postgres -c "CREATE ROLE replicator REPLICATION LOGIN PASSWORD '"'copy'"'" -c "SELECT pg_reload_conf()" >/dev/null'
docker run -d --name "$second" --network "$network" -e PGPASSWORD=copy --user postgres \
  --entrypoint sh postgres:18-alpine -euc "
  pg_basebackup -h $first -U replicator -D \$PGDATA -R -X stream --checkpoint=fast
  chmod 700 \$PGDATA
  exec postgres" >/dev/null
finish_waiting 'the standby' docker exec "$second" pg_isready -h 127.0.0.1
docker exec "$first" psql -qU postgres -c "ALTER SYSTEM SET synchronous_standby_names = '*'" \
  -c 'SELECT pg_reload_conf()' >/dev/null
synced() { [ "$(docker exec "$first" psql -qAtU postgres -c "SELECT sync_state FROM pg_stat_replication")" = sync ]; }
finish_waiting 'the copy' synced

echo '== Start two application servers'
docker compose up -d --wait >"$log" 2>&1 || { cat "$log" >&2; exit 1; }
# shellcheck disable=SC2046 # One word for each container.
restarts() { docker inspect -f '{{.RestartCount}}' $(docker compose ps -q app worker pooler) | paste -sd ' '; }

echo "== $students students take an exam"
docker run -d --name "$first-exam" --rm --network "$network" -v "$PWD:/repo:ro" -w /repo \
  -e DATABASE_OWNER_URL=postgres://coderog_owner:owner@database:5432/coderog node:24-alpine \
  node apps/api/test/load/exam.ts --retry --students "$students" --url http://proxy:80 \
  --start-window 20 --save-every 20 --rounds 2 >/dev/null
docker logs -f "$first-exam" >"$log" 2>&1 &
exam=$!
finish_waiting 'the exam' grep -q 'students start' "$log"
sleep 25

echo '== The database dies'
docker kill "$first" >/dev/null
docker network disconnect "$network" "$first"
sleep "${NOTICE_SECONDS:-5}" # As long as a watcher needs to be sure.
docker exec "$second" pg_ctl promote -D /var/lib/postgresql/18/docker >/dev/null
docker network disconnect "$network" "$second"
docker network connect --alias database "$network" "$second"
echo '== The standby has taken over'
docker exec "$second" psql -qU postgres -c "ALTER SYSTEM SET synchronous_standby_names = ''" -c 'SELECT pg_reload_conf()' >/dev/null

wait "$exam"
cat "$log"
if ! { grep -q 'missing or wrong answer: 0$' "$log" && grep -q 'Failed requests: {}' "$log"; }; then
  echo 'FAILED' >&2
  docker compose logs --tail 5 app worker >&2
  exit 1
fi
again=$(restarts)
echo "Times that the servers had to be started again: $again"
[[ $again =~ ^[0\ ]+$ ]] || {
  echo 'FAILED: a server stopped' >&2
  docker compose logs app worker | grep -vE '"level":(30|50)' | tail -40 >&2
  exit 1
}
