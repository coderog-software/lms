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

Set `SMTP_URL` and `MAIL_FROM` in `.env` to send invitations, password resets and [news](messages.md). Without them, staff
create one-time links on a person's page and hand them over. The `worker` container sends the email;
`docker compose logs worker` shows problems. It does four things at a time; set `WORKER_CONCURRENCY`
for more when thousands of messages take too long. Organizations set up SMS and WhatsApp themselves.

## Online classes

Classes can use private rooms on a Jitsi server. The default is `meet.jit.si`, where whoever opens the
room has to sign in. To use your own server, set `JITSI_URL`. If it only lets people in with a signed
token, also set `JITSI_APP_ID` and `JITSI_APP_SECRET` to the values in its configuration. The token names
teachers as owners of the room. Links that teachers paste need no settings.

Organizations can also connect [Zoom or Google Meet](integrations.md#zoom) themselves.

## Plugins

`PLUGINS` in `.env` lists what this server loads. `@coderog/plugin-ai-questions` comes with it and offers
[help with quiz questions](integrations.md#help-with-quiz-questions). Others go into the folder `plugins`. A
plugin can do and read everything that the server can, so read
[Installing a plugin](plugins.md#installing-a-plugin) first.

## Webhooks into your own network

[Webhooks](integrations.md#webhooks) and organizations choose addresses themselves, so the server refuses
addresses inside your network. If you run it only for yourself and want to reach another program there, set
`PRIVATE_WEBHOOKS=true`. Never do that when others can create organizations.

## Uploaded files

Files are kept in the Docker volume `files`, up to `MAX_UPLOAD_MB` each and `TENANT_STORAGE_GB` for
each organization. That suits one machine.

With several machines or many videos, use S3 or something compatible, such as Cloudflare R2. Set
`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` in `.env`.
Browsers then send and fetch files there directly, with links that expire. That needs:

- A private bucket at an `https://` address that browsers can reach.
- A CORS rule on the bucket that allows `PUT` with the `Content-Type` header from your sites' addresses.

Choose before people upload files. Changing the setting later doesn't move existing files; copy them
yourself, with the same names.

Files are checked for their type and size, not for viruses.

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

`--domain` is optional. It marks the domain as verified, so check who owns it first. Organizations can also
add [their own domain](integrations.md#your-own-web-address), with a proof in the DNS.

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

Uploaded files are not in the database. Unless they are in S3, copy them too:

```sh
docker compose exec -T app tar -C /data/files -cz . > files.tar.gz
```

Restore into an empty database:

```sh
docker compose stop app worker
docker compose exec -T db pg_restore -U postgres -d coderog --clean --if-exists < coderog.dump
docker compose start app worker
docker compose exec -T app tar -C /data/files -xz < files.tar.gz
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
