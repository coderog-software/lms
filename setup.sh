#!/bin/sh
# Creates .env with random passwords and keys. Never replaces an existing file.
set -eu
cd "$(dirname "$0")"
if [ -e .env ]; then
  echo ".env already exists; nothing changed."
  exit 0
fi
# 32 random bytes in hex.
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(secret)/" \
    -e "s/^OWNER_PASSWORD=.*/OWNER_PASSWORD=$(secret)/" \
    -e "s/^APP_PASSWORD=.*/APP_PASSWORD=$(secret)/" \
    -e "s/^APP_KEY=.*/APP_KEY=$(secret)/" .env.example > .env
echo "Created .env. Edit the name and address in it, then run: docker compose up -d --build"
