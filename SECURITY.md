# Security

Please don't open a public issue for a security problem. Use **Report a vulnerability** on the
repository's [Security tab](https://github.com/coderog-software/lms/security/advisories/new).

Say what you did, what happened, and what an attacker could gain. Access to another tenant's data is
always treated as critical.

Only the newest version gets fixes. See [Upgrade](docs/recovery.md#upgrade).

## What was checked for version 1.0

The authors reviewed these parts in December 2026 and found no open serious problem:

- keeping organizations apart, with tests that try to break it for every table
- signing in, two-factor login, sessions, password links and limits on guessing
- permissions of every route, for each role
- uploads and downloads, and who may open a file
- payment messages, webhooks, plugins and calls to addresses that others choose
- response headers, secrets in the database, and the rights of containers and database users
- known problems in the packages that are used (`pnpm audit`)

**Nobody from outside has reviewed it yet.** Have that done before you keep the data of many
organizations. Uploads are checked for viruses only if you
[add a scanner](docs/hosting.md#virus-scanning).
