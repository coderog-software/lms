#!/bin/sh
# Creates .env with random passwords. Never replaces an existing file.
set -eu
cd "$(dirname "$0")"
if [ -e .env ]; then
  echo ".env already exists; nothing changed."
  exit 0
fi
secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(secret)/" \
    -e "s/^OWNER_PASSWORD=.*/OWNER_PASSWORD=$(secret)/" \
    -e "s/^APP_PASSWORD=.*/APP_PASSWORD=$(secret)/" .env.example > .env
echo "Created .env. Edit the name and address in it, then run: docker compose up -d --build"
