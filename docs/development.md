# Development

You need Node.js 24, pnpm 10 and Docker.

```sh
pnpm install
pnpm build
pnpm test:db          # starts a throwaway PostgreSQL, PgBouncer, S3 storage and mailbox
pnpm test
```

## Run it

`pnpm test` also creates the demo organizations in the throwaway database. Then:

```sh
pnpm --filter @coderog/web dev      # rebuilds the web interface when files change
pnpm --filter @coderog/api dev      # restarts the server when files change
```

Give the demo accounts a password, then open <http://brightpath.localhost:3000> and sign in with a
role's name, such as `owner`:

```sh
cd apps/api
DEMO_PASSWORD="correct horse battery" node --env-file=../../.env.development dist/cli/main.js demo:seed
```

To send email, also run `node --env-file=../../.env.development dist/worker.js` in `apps/api`, and
read it at <http://localhost:8025>. Settings are in `.env.development`.

## Checks

| Command          | What it checks                                                                 |
| ---------------- | ------------------------------------------------------------------------------ |
| `pnpm lint`      | Code rules, formatting and module boundaries                                   |
| `pnpm typecheck` | Types                                                                          |
| `pnpm build`     | Builds everything; fails when the first page exceeds 200 KB                    |
| `pnpm test`      | Rules, API and tenant isolation, through PgBouncer                             |
| `pnpm e2e`       | Browser, accessibility, phone and right-to-left tests against a running server |

`pnpm e2e` also needs the worker, for email. It uses port 3000, or `E2E_PORT`, and the demo password above, or `DEMO_PASSWORD`. Run `pnpm --filter @coderog/web exec playwright install
chromium` once first.

`pnpm test` uses an imitation of the virus scanner. To test with a real one, set `TEST_CLAMAV=host:3310`.

## Load tests

Never use these on a server that people use. They need the address of the database owner, because they
create organizations and delete them again. Start a server with `TENANCY_MODE=multi` first.

`apps/api/test/load/daily.ts` is an ordinary busy hour. Requests arrive at a fixed rate, whether or not
the server keeps up. It fails when a request fails, or when more than one in twenty takes longer than half a second:

```sh
DATABASE_OWNER_URL=postgres://... node apps/api/test/load/daily.ts --rate 300 --url http://127.0.0.1:3000
```

`apps/api/test/load/exam.ts` lets simulated students take one exam together. Some of their saves lose
the connection on purpose. At the end it compares every answer in the database with what each student
gave:

```sh
DATABASE_OWNER_URL=postgres://... node apps/api/test/load/exam.ts --students 10000 --url http://127.0.0.1:3000
```

## Recovery tests

They use containers of their own and remove them:

```sh
docker/test-recovery.sh c935284     # upgrade from that version, backup, total loss, restore
docker build -t coderog-lms .
docker/test-failover.sh             # the database dies during an exam
```
