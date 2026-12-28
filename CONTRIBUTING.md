# Contributing

Thank you for helping. For anything larger than a small fix, open an issue first so we can agree on
the approach.

1. Follow the [development guide](docs/development.md) to run the project.
2. Create a branch and make your change, with tests.
3. Run `pnpm lint`, `pnpm typecheck`, `pnpm build` and `pnpm test`.
4. Open a pull request that says what changes for users.

## Rules that reviewers check

- Every new tenant table has `tenant_id`, forced row-level security and foreign keys that include
  `tenant_id`. The tests fail otherwise.
- Every new endpoint has a test in which another tenant tries to reach the same record.
- Modules use each other only through `index.ts`.
- Text shown to people goes in every file in `apps/web/src/locales`.
- Layout uses start and end (`ps-4`, `text-start`), not left and right, so right-to-left languages work.

## Sign your commits off

Add `Signed-off-by: Your Name <you@example.com>` with `git commit -s`. It means you agree to the
[Developer Certificate of Origin](https://developercertificate.org/): you wrote the change or may
share it under this project's license.

## Translations

The Sinhala, Tamil and Arabic texts are first drafts and need a review by native speakers.
Corrections are very welcome.
