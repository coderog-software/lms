# Backups, upgrades and recovery

These scripts work on one server, with the database that comes with CodeROG. For a database that somebody
else runs, see [the end of this page](#with-a-database-on-its-own-server).

If you start CodeROG with several `-f` files, write them into `.env` once. The scripts and every other
command then use the same ones:

```sh
COMPOSE_FILE=compose.yaml:compose.https.yaml
```

## Make a backup

```sh
./backup.sh
```

This saves the database and the uploaded files in `backups/`, in a folder with the time in UTC as its
name. People can go on working. Files that are in S3 are not included; turn on versions or copies there.

Set `BACKUP_PASSWORD` in `.env`. Backups are then encrypted, which needs the program `gpg`, and they also
contain `.env`. **Write the password down somewhere else.** Nobody can open the backups without it. If
you don't set one, keep a copy of `.env` yourself. Its `APP_KEY` belongs to the data: without it,
two-factor login and saved accounts of other services stop working.

### Every night

Run `crontab -e` and add a line like this, with your own folder:

```cron
0 2 * * * cd /opt/lms && ./backup.sh >> backups/log 2>&1
```

The last 14 backups are kept. `BACKUP_KEEP` in `.env` changes that.

### Copy them to another place

A backup on the same machine doesn't help when the machine is gone. Copy the folder `backups` to
another place each night, such as with [rclone](https://rclone.org) or [restic](https://restic.net).

## Test a backup

```sh
./restore.sh --check                               # the newest one
./restore.sh --check backups/2027-01-31T02-00-00Z
```

This restores into a temporary database, counts organizations and people, and compares every uploaded
file with the database. It changes nothing. Do it once a month, and after you change how backups are made.

## Restore a backup

```sh
./restore.sh backups/2027-01-31T02-00-00Z
```

The database becomes what it was at that time. **Everything entered since then disappears from the
site**, so the script asks first. The present data stays in use until the backup is completely restored.
Then the site is closed for a moment and changes over.

The data from before is still there, under the name `coderog_before_restore`. The script prints the command that
deletes it. Uploaded files are only added, never deleted.

An [organization that was deleted](platform.md#deleting) after the backup is back too. Delete it again.

A backup from an older version of CodeROG works too. The database is updated at the end.

## Start again on a new server

1. Install Docker, Git and `gpg`. Get CodeROG and copy your backup to it:

   ```sh
   git clone https://github.com/coderog-software/lms.git && cd lms
   git checkout v1.0.0        # the version that you used, or a newer one
   ```

2. Put `.env` back. From an encrypted backup, this asks for the password:

   ```sh
   gpg --decrypt backups/2027-01-31T02-00-00Z/env.gpg > .env && chmod 600 .env
   ```

3. Restore. This also starts everything:

   ```sh
   docker compose build
   ./restore.sh backups/2027-01-31T02-00-00Z
   ```

4. Point your domain at the new server.

## Upgrade

1. Read what changed in the [changelog](../CHANGELOG.md).
2. Make a backup, then get the new version and start it:

   ```sh
   ./backup.sh
   git fetch --tags && git checkout v1.2.0        # the new version
   ./setup.sh                                     # adds settings that are new, and changes nothing else
   docker compose up -d --build
   ```

The database is updated before the new version starts. If that fails, the new version doesn't start, and
`docker compose logs migrate` shows why. The old version keeps
running while the new one is built.

Installations from before platform administration existed (December 2026) need a database user once.
Run this before the last command:

```sh
docker compose up -d --wait db
docker compose exec db sh /docker-entrypoint-initdb.d/02-platform-role.sh
```

### Go back to the old version

An old version can't use a database that a newer one has updated. Go back with the backup:

```sh
git checkout v1.0.0        # the old version
docker compose build
./restore.sh backups/2027-01-31T02-00-00Z
```

## With a database on its own server

`backup.sh` and `restore.sh` don't work there. Use the backups of your database service, with recovery to
a point in time, and keep them for at least two weeks. Try a restore before people use the site.

For a copy of your own, use the administrator of the database. Row-level security hides the data from
the other users, also from `coderog_owner`:

```sh
pg_dump -Fc "postgres://administrator@db.example.com/coderog" > coderog.dump
```

Keep `.env` and the uploaded files too.

## How this is tested

Two scripts run against every change on GitHub, and you can run them yourself:

- `docker/test-recovery.sh` installs an old version, upgrades it, makes an encrypted backup, deletes
  everything, restores, and compares the data. It also restores a backup of the old version, and checks
  that damaged backups are refused.
- `docker/test-failover.sh` stops the database while 1,000 students take an exam, lets a standby take over,
  and compares every answer.
