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
