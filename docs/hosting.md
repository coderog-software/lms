# Hosting

## One server

Follow the steps in the [README](../README.md#try-it). A server with 2 GB of memory is the target
for one tutor.

## HTTPS and your own address

1. Point your domain's DNS at the server, and open ports 80 and 443.
2. Set `BASE_DOMAIN` in `.env`, such as `classes.example.com`. Links in emails then start with
   `https://`. Set `PUBLIC_URL` only if people use another address.
3. Start with the web server included:

```sh
docker compose -f compose.yaml -f compose.https.yaml up -d --build
```

Certificates are requested on the first visit. With many organizations, also point
`*.BASE_DOMAIN` at the server.

## The first owner

Every organization needs an owner. This prints a one-time link for choosing a password:

```sh
docker compose run --rm migrate node dist/cli/main.js owner:invite \
  --slug main --name "Nimali Perera" --email nimali@example.com
```

`--slug` is `main` in single mode. Use `--username` for someone without email. Run it again to get a
new link if every owner is locked out.

## Email

Set `SMTP_URL` and `MAIL_FROM` in `.env` to send invitations and password resets. Without them, staff
create one-time links on a person's page and hand them over. The `worker` container sends the email;
`docker compose logs worker` shows problems.

## Organizations

In `multi` mode, `BASE_DOMAIN` itself shows the platform's own site, where administrators add
organizations and people can sign up. See [Platform administration](platform.md). The command line can
also add one, with its own domain:

```sh
docker compose run --rm migrate node dist/cli/main.js tenant:create \
  --slug sunrise --name "Sunrise Institute" --type tuition_center \
  --locale si --locales si,en,ta --time-zone Asia/Colombo --currency LKR \
  --domain learn.sunrise.example
```

`--domain` is optional. It marks the domain as verified, so check who owns it first.

## More than one application server

```sh
docker compose -f compose.yaml -f compose.https.yaml -f compose.scale.yaml up -d --build
```

This adds PgBouncer and runs two application servers. Set `APP_SERVERS` in `.env` for more. They all
run on one machine; for several machines, run the same image and point `DATABASE_URL` at PgBouncer.

## Backups

Dump as the `postgres` user, because row-level security also applies to the table owner:

```sh
docker compose exec -T db pg_dump -U postgres -Fc coderog > coderog.dump
```

Restore into an empty database:

```sh
docker compose stop app worker
docker compose exec -T db pg_restore -U postgres -d coderog --clean --if-exists < coderog.dump
docker compose start app worker
```

Keep copies on another machine, along with `.env`. Without its `APP_KEY`, two-factor codes from a
restored database don't work; people then need a recovery code or a reset.

## Upgrades

Take a backup, then:

```sh
git pull
docker compose up -d --build
```

Installations from before phase 3 (platform administration) need a new password and database user
once, between those two commands:

```sh
./setup.sh                      # adds missing secrets to .env and changes nothing else
docker compose up -d --wait db
docker compose exec db sh /docker-entrypoint-initdb.d/02-platform-role.sh
```

Database updates run before the new version starts. Use the same `-f` files that you started with.

## Behind another web server

If something else handles HTTPS, forward requests to port 3000 and keep the original `Host` header.
Set `TRUST_PROXY=true` for the app only if that server overwrites `X-Forwarded-*` headers. Secure
cookies and limits on password guessing depend on it. Also set `PUBLIC_URL` to the `https://` address. Don't
forward `/internal/`.
