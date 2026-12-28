#!/bin/sh
# Creates .env with random passwords and keys. For an existing .env, adds only what is missing.
set -eu
cd "$(dirname "$0")"
# 32 random bytes in hex.
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
if [ ! -e .env ]; then
  cp .env.example .env
  echo "Created .env. Edit the name and address in it, then run: docker compose up -d --build"
fi
# A file without a final line break would swallow the first new line.
[ -z "$(tail -c 1 .env)" ] || echo >> .env
for name in POSTGRES_PASSWORD OWNER_PASSWORD APP_PASSWORD PLATFORM_PASSWORD APP_KEY; do
  if grep -q "^$name=." .env; then continue; fi
  if grep -q "^$name=" .env; then
    # Written through a copy, because sed -i differs between systems.
    sed "s/^$name=.*/$name=$(secret)/" .env > .env.new && cat .env.new > .env && rm .env.new
  else
    echo "$name=$(secret)" >> .env
  fi
  echo "Added $name."
done
