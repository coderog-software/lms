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
each organization. That suits one machine. If you keep them in a folder of your own instead, its file system
must support hard links, as all usual ones on Linux do.

With several machines or many videos, use S3 or something compatible, such as Cloudflare R2. Set
`S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` in `.env`.
Browsers then send and fetch files there directly, with links that expire. That needs:

- A private bucket at an `https://` address that browsers can reach.
- A CORS rule on the bucket that allows `PUT` with the `Content-Type` header from your sites' addresses.

Choose before people upload files. Changing the setting later doesn't move existing files; copy them
yourself, with the same names.

Files are checked for their type and size, and for viruses if you add a scanner.

## Virus scanning

Students and teachers share files, so checking them is worth it when the server has room.
[ClamAV](https://www.clamav.net) needs about 1 GB of memory for its virus definitions, more than everything
else together. That is why it is a choice: use a server with 4 GB, and leave it out on one with 2 GB. Add its
file to the ones you start with, such as:

```sh
docker compose -f compose.yaml -f compose.https.yaml -f compose.antivirus.yaml up -d --build
```

- Every file for a lesson, a task, a student's work or a bank slip is checked before anyone can open it. A
  file with a virus is deleted, the person is told, and the activity log shows who sent it.
- **While the scanner is not running, nobody can upload files.** It needs up to a minute to start. Everything
  else keeps working. `docker compose logs antivirus` shows problems.
- It looks for new virus definitions four times a day. The server must be able to reach
  `database.clamav.net`. Uploads wait while it loads them, about 40 seconds in our test.
- Most files take less than a second, and one of 100 MB takes a few seconds. A ZIP file that takes longer
  than two minutes or holds more than 10,000 files is refused, because it could not be checked completely.
- `MAX_UPLOAD_MB` can be 2000 at most, because ClamAV cannot check larger files.

To use a ClamAV server that you already have, set `CLAMAV_ADDRESS=host:3310` in `.env` instead of adding the
file. Use the settings
from `compose.antivirus.yaml` there. The connection is not
encrypted, so keep it inside your own network.

What it does not do: files from before you turned it on are not checked. No scanner finds every virus, and
none can look into a ZIP file or document with a password. The logo of an organization is not checked;
only administrators can change it, and only to a picture. With S3, the application fetches each new file once
to check it.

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

## Which size

Measured with the [load tests](development.md#load-tests) on one machine with 4 cores, which also had to make
the requests. In the last column, 19 of 20 requests were answered within that time.

| Setup                                      | Cores                       | Requests each second | Answered within |
| ------------------------------------------ | --------------------------- | -------------------- | --------------- |
| `compose.yaml`                             | 1, with 2 GB of memory      | 50                   | 0.03 seconds    |
| The same                                   | 1, with 2 GB of memory      | 150                  | 0.15 seconds    |
| With `compose.scale.yaml`                  | 3                           | 300                  | 0.02 seconds    |
| With `compose.scale.yaml`, `APP_SERVERS=3` | 4, shared with the requests | 500                  | 0.03 seconds    |

More than that needs several machines, which we have not measured. From the work that each request
caused, we expect 1,500 requests each second to need about 8 application servers and a database with 4 cores.

A student who works through lessons makes a request every few seconds, so 300 each second are roughly
1,500 people at the same moment. An application server uses one core, so more servers than cores don't help.

## More than one application server

```sh
docker compose -f compose.yaml -f compose.https.yaml -f compose.scale.yaml up -d --build
```

This adds PgBouncer, a pooler that lets many servers share a few connections to the database, and runs two
application servers. Set `APP_SERVERS` in `.env` for more. If one stops, the others carry on.

## A database on its own server

For a site that must stay open when a machine fails, let the database run elsewhere, with a standby that
takes over under the same address. Most cloud providers sell PostgreSQL like that. Use version 18.

1. Connect as the administrator of the database and create the users. Take the passwords from `.env`:

   ```sql
   CREATE ROLE coderog_owner LOGIN NOBYPASSRLS PASSWORD '...';     -- OWNER_PASSWORD
   CREATE ROLE coderog_app LOGIN NOBYPASSRLS PASSWORD '...';       -- APP_PASSWORD
   CREATE ROLE coderog_platform LOGIN NOBYPASSRLS PASSWORD '...';  -- PLATFORM_PASSWORD
   GRANT coderog_owner TO CURRENT_USER;
   CREATE DATABASE coderog OWNER coderog_owner;
   REVOKE ALL ON DATABASE coderog FROM PUBLIC;
   GRANT CONNECT ON DATABASE coderog TO coderog_app, coderog_platform;
   ```

2. Connect to the new database `coderog` and set the rights there:

   ```sql
   ALTER SCHEMA public OWNER TO coderog_owner;
   REVOKE ALL ON SCHEMA public FROM PUBLIC;
   GRANT USAGE ON SCHEMA public TO coderog_app, coderog_platform;
   ```

3. Set these in `.env`, then start:

   ```sh
   DATABASE_HOST=db.example.com:5432
   DATABASE_OPTIONS=?sslmode=require
   DATABASE_TLS=require
   COMPOSE_FILE=compose.yaml:compose.https.yaml:compose.scale.yaml:compose.database.yaml
   ```

   With `sslmode=require`, the application also checks the certificate of the database. Many providers sign
   it themselves. Download their certificate file then, and set `DATABASE_CA=./database-ca.pem`.

Ask for a standby that confirms each change before it counts (synchronous). Otherwise the last
moments before a failure can be lost. In our test with 1,000 students in an exam, the site was away for the
time the standby needed to take over plus about one second, and no answer was lost. Browsers keep
answers and send them again.

## Several machines

Run the same version and the same `.env` on each machine, with a load balancer in front that handles HTTPS
and checks `/health/ready`. This needs [S3](#uploaded-files) for uploads and a database on its own server.
Follow [Behind another web server](#behind-another-web-server) for the load balancer. Upgrade one machine
first; it updates the database.

We have tested several servers on one machine, but not yet several machines.

## Backups and upgrades

See [Backups, upgrades and recovery](recovery.md). Set up nightly backups before people use the site.

## Behind another web server

If something else handles HTTPS, forward requests to port 3000 and keep the original `Host` header.
Set `TRUST_PROXY=true` for the app only if that server overwrites `X-Forwarded-*` headers. Secure
cookies and limits on password guessing depend on it. Also set `PUBLIC_URL` to the `https://` address. Don't
forward `/internal/`.
