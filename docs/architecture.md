# Architecture

CodeROG is a modular monolith: one application, split into modules with enforced boundaries.

| Part                  | Technology                                                        |
| --------------------- | ----------------------------------------------------------------- |
| `apps/api`            | NestJS on Fastify, Drizzle for queries                            |
| `apps/web`            | React, Tailwind CSS, i18next; built by Vite and served by the API |
| `packages/contracts`  | Zod schemas and types that both sides share                       |
| `packages/plugin-sdk` | Types and a check for [plugins](plugins.md)                       |
| Background work       | A worker process that takes jobs from PostgreSQL                  |
| Database              | PostgreSQL 18, with plain SQL migrations                          |

## Tenant isolation

All tenants share one database. Several independent layers keep them apart.

1. **The address decides the tenant.** `TenantResolver` looks up the `Host` header. Unknown and
   suspended tenants stop there. A client can't choose a tenant any other way.
2. **Each transaction names its tenant.** Modules reach data only through `TenantDb.run()`, which
   sets `app.tenant_id` for that transaction. It ends with the transaction, so it is safe behind
   PgBouncer.
3. **PostgreSQL checks again.** Row-level security limits every query to that tenant. With no tenant
   set, a query returns nothing.
4. **The application's database user is weak.** `coderog_app` owns no tables and can't bypass
   row-level security. It can't read the list of tenants; it can only ask about one address at a time.
5. **Foreign keys include `tenant_id`**, because PostgreSQL doesn't apply row-level security to them.

`apps/api/test/schema.test.ts` checks every table for these rules, and `isolation.test.ts` tries to
break them.

Each server remembers an address for 30 seconds, so a suspended tenant can keep working for up to 30
seconds on other servers.

## Database connections

- `transaction()` in `database/connections.ts` is used instead of the one of Drizzle, which loses a
  connection when the database stops at the wrong moment. While the database is away, requests get a `503`
  and browsers try again.
- A query that is used often gets a name, so PostgreSQL plans it once for each connection. PgBouncer passes
  these names on. Row-level security is part of the plan and reads the tenant each time.

## The platform's own site

In `multi` mode, `BASE_DOMAIN` itself belongs to no tenant. It serves only `/api/v1/platform`, and
tenants' addresses never do. The `platform` module has its own accounts, sessions and database user,
`coderog_platform`. That user can create tenants and count their people, but can't read them. The
module is not loaded in `single` mode.

## Modules

```text
apps/api/src/modules/
├── tenancy/        Finds the tenant and guards the database
├── organization/   Settings, branding and branches
├── closing/        Takes all data out, and deletes an organization
├── platform/       Sign-up, organizations and platform administrators
├── access/         What a person may do, and the decorators that protect routes
├── identity/       Signing in, sessions, people and roles
├── audit/          The activity log
├── courses/        Courses, lessons, enrollment and progress
├── classes/        Classes, weekly timetables, attendance and online meetings
├── assessments/    Assignments, question banks, quizzes, marking and grades
├── finance/        Fees, invoices, coupons, payments, refunds and payment services
├── messages/       News by email, SMS and WhatsApp
├── reports/        Report cards, certificates and analytics
├── integrations/   Zoom, Google Meet, plugins and the accounts of each organization there
├── events/         Tells webhooks and plugins what happened
├── webhooks/       Sends events to other systems
├── domains/        Organizations' own web addresses
├── plans/          What the plan of an organization allows
├── announcements/  News for a class, a branch or everyone
├── files/          Where uploaded content is stored
├── jobs/           Background work
├── mail/           Sends email
└── health/         Checks for load balancers
```

A module exposes what others may use in `index.ts`. `pnpm boundaries` fails when code reaches past
it, uses the raw database pool, or creates an import cycle.

## Protecting a route

Every route needs `@Public()`, `@SignedIn()`, `@RequirePermission('...')` or `@PlatformOnly()`. A route without one is
refused, and `permissions.test.ts` fails until each route is listed there with the roles that may use
it. A permission can be limited to a branch, so the service must also check _where_ with
`auth.access`. See [Accounts and permissions](accounts.md).

Teachers may change their own courses without any permission, so those routes only need a signed-in
person and `CourseAccess` decides for each course. `courses.test.ts` lists who may do what. Classes work
the same way, with `ClassAccess` and `classes.test.ts`, and so do assignments and quizzes, with
`AssessmentAccess` and `assessments.test.ts`.

## Uploaded files

An upload has three steps, the same for a local folder and for S3: ask for a place, send the content,
report that it is complete. The server then checks the size and the first bytes, asks the virus scanner if
there is one, and only then shows the file. What was checked can't be replaced: a folder never overwrites a
file, and with S3 an upload arrives as `<name>.upload` and exactly the checked version is copied. Every download checks again whether the person may see it. The module that owns a file, such
as a lesson or a student's work, registers that rule with the `files` module.

## Exams

- `clock.ts` holds every rule about time, and uses only the server's clock.
- The browser's `AnswerSaver` keeps each answer until the server confirms it, and sends changes in
  bundles every 15 to 45 seconds. Saving the same answer twice is harmless, and an older answer never
  replaces a newer one.
- No job ends an exam. An attempt whose time is over is handed in and marked when someone next looks
  at it, so 10,000 attempts that end together cause no burst of work.
- Each server keeps the questions of recent quizzes in memory.
- The questions that a student gets at random are chosen once, at the start, and saved with the attempt.
  The values of calculations are not saved: they always follow from the attempt and the question.
- Formulas (`packages/contracts/src/formula.ts`) have a small reader of their own. Nothing that a teacher
  writes is ever run as code.

## Money

- An amount is a whole number of the smallest unit of its currency. There are no fractions anywhere.
- `invoices.paid`, `payments.allocated` and `payments.refunded` are sums that only database triggers
  change. Checks in the database refuse a payment that is used twice or an invoice that is overpaid.
- Billing looks for invoices that should exist and don't, so it can run at any time and as often as it
  likes. A unique key stops a second invoice for the same fee, student and month.
- Only a signed message marks an online payment as received, never the return of the browser. Messages
  can come late, twice or in the wrong order. Each payment is locked while one is handled, and the
  number of the payment service counts once.
- Money that no longer fits, such as for an invoice that was paid in the meantime, is kept as unused
  money of the student. It is never dropped.
- PayHere can't recognize a repeated request. So a charge of a saved card, or a refund, is stored before
  the request goes out. If the answer is lost, it stays open and blocks another one: the worker asks
  PayHere about a charge, and a person decides about a refund. Unique keys in the database allow one open
  charge for each card and one open refund for each payment.
- The token of a saved card is encrypted with `APP_KEY` and forgotten when the card is not used any more.
- Another payment service is a [plugin](plugins.md#payments): it opens its payment page and reads its
  messages. The rules above are the same for all of them. Saved cards and refunds work with PayHere only.

## Messages

- A module that has news calls `Messages.notify()` with ids, in the transaction of the change. It also
  registers a function that turns these ids into people and values. That runs later in the worker, so
  news that was deleted in the meantime is not sent.
- `messages` has one row for each person, channel and thing that happened, with a unique key, so a job
  that runs twice sends nothing twice.
- A row is marked as being sent before the service is called. If the worker stops then, or the service
  gives no clear answer, the message counts as failed and a person decides.
- Another SMS service is a [plugin](plugins.md#sms).

## Integrations

- Nothing calls another service inside a transaction. The change is saved first, and a problem at the
  service is shown and can be tried again.
- Secrets of organizations are encrypted with `APP_KEY`, and each is tied to its organization and service.
- `Events.emit()` runs in the transaction of the change, and writes nothing when nobody listens. Webhooks
  are sent by the worker, at least once, and never to an address inside the own network. The address is
  checked after the DNS answered, for the very connection that is used.
- An API key works out its rights for each request: what its person may do now, limited to what the key
  got. Routes opt in with `apiKeys`; without it, only a person can use them.
- Plugins run inside the server with all of its rights. Only the operator can install one.

## Reports

- A published report card is a copy in the database. The worker makes them in groups of 100, and all
  appear together.
- Analytics are single queries that the database adds up. They are never read row by row.

## Background work

Slow work, such as email, goes through `JobQueue.add()` in the same transaction as the change that
causes it. The worker runs it as the right tenant and tries again after a failure, up to five times.
Payloads hold ids, never personal details or secrets. A job can run twice if a worker stops halfway,
so handlers must allow that.

Each worker runs several jobs at a time. Jobs that can wait, such as messages, give way to jobs that a
person waits for.

## Adding a tenant table

1. Add a migration in `apps/api/migrations`. Never edit one that has been released.
2. Copy the policy, `FORCE ROW LEVEL SECURITY` and `GRANT` lines from `0002_organization.sql`.
3. Use `(tenant_id, other_id)` for foreign keys to other tenant tables.
4. Add the table to `apps/api/src/database/schema.ts`.
5. Say in `apps/api/src/modules/closing/exported-tables.ts` if owners get it when they download all
   data. A test fails until you do. Rows go away with the organization by `ON DELETE CASCADE`.

## Cells

Each tenant records a `cell_id`. A very large installation can run several independent copies, called
cells. A server answers `421` for a tenant that lives in another cell. Routing between cells is not
built yet.
