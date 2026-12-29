#!/usr/bin/env bash
# Saves the database and the uploaded files in a new folder. People can go on working meanwhile.
#   ./backup.sh [folder]        The default is ./backups. See docs/recovery.md.
set -euo pipefail
target_root=$(mkdir -p "${1:-$(dirname "$0")/backups}" && cd "${1:-$(dirname "$0")/backups}" && pwd)
cd "$(dirname "$0")"

# A setting from the environment, or else from .env.
setting() {
  if [ -n "${!1:-}" ]; then printf '%s' "${!1}"; elif [ -f .env ]; then sed -n "s/^$1=//p" .env | tail -n 1; fi
}
password=$(setting BACKUP_PASSWORD)
keep=$(setting BACKUP_KEEP)
keep=${keep:-14}
[[ $keep =~ ^[1-9][0-9]*$ ]] || { echo "BACKUP_KEEP must be a number, 1 or more." >&2; exit 1; }
[ -z "$password" ] || command -v gpg >/dev/null || { echo "BACKUP_PASSWORD needs the program gpg." >&2; exit 1; }

umask 077
name=$(date -u +%Y-%m-%dT%H-%M-%SZ)
# The name shows that it is not complete yet. A failed backup never looks like a good one.
work="$target_root/.unfinished-$name"
trap 'rm -rf "$work"' EXIT
mkdir "$work"

# Writes standard input to a file, encrypted if there is a password.
save() {
  if [ -n "$password" ]; then
    gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file <(printf '%s' "$password") \
      --symmetric --cipher-algo AES256 --compress-algo none --output "$work/$1.gpg"
  else
    cat > "$work/$1"
  fi
}

# As postgres, because row-level security also applies to the owner of the tables.
docker compose exec -T db pg_dump -U postgres -Fc coderog < /dev/null | save database.dump

# After the database: a file that arrives in between is then only one too many.
if [ -z "$(setting S3_ENDPOINT)" ]; then
  docker compose run --rm -T --no-deps worker tar -C /data/files --exclude '*.part' -cz . < /dev/null | save files.tar.gz
else
  echo "Uploaded files are in S3 and not part of this backup."
fi

# Tells later whether an APP_KEY belongs to this backup, without giving it away.
printf '%s' "$(setting APP_KEY)" | sha256sum | cut -d ' ' -f 1 > "$work/app-key.sha256"
if [ -n "$password" ] && [ -f .env ]; then
  save env < .env
else
  echo "Keep a copy of .env too, at another safe place. It is included only when BACKUP_PASSWORD is set."
fi
(cd "$work" && sha256sum -- * > SHA256SUMS)
mv "$work" "$target_root/$name"
echo "Saved $target_root/$name ($(du -sh "$target_root/$name" | cut -f 1))"

# Only folders that this program named.
find "$target_root" -mindepth 1 -maxdepth 1 -type d \
  -name '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]-[0-9][0-9]-[0-9][0-9]Z' | sort -r |
  tail -n "+$((keep + 1))" | while read -r old; do
  rm -r -- "$old"
  echo "Removed the old backup $(basename "$old")"
done
