# CodeROG LMS

An open-source learning management system for one tutor, or for a network of institutes in several
countries. One installation can host many organizations (tenants), each with its own data, branding
and web address.

> A tutor can publish courses with lessons, videos and files, enroll
> students, hold classes on a weekly timetable, take attendance, set assignments and timed exams,
> collect fees, and send report cards and certificates to families. It connects to Zoom, Google Meet
> and other systems. See the [roadmap](#roadmap).

## Try it

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```sh
git clone https://github.com/coderog-software/lms.git
cd lms
./setup.sh                      # creates .env with random passwords
docker compose up -d --build
docker compose run --rm migrate node dist/cli/main.js owner:invite --name "Your Name" --username owner
```

The last command prints a one-time link. Open it, choose a password and sign in as `owner`. The site
is at <http://localhost:3000>. To change the name, language, time zone or colour, edit `.env` before
the first start.

### Try many organizations on one server

Set `TENANCY_MODE=multi` in `.env`, then:

```sh
docker compose up -d --build
docker compose run --rm migrate node dist/cli/main.js demo:seed
```

The second command prints the password for the demo accounts. Sign in with a role's name, such as
`owner`, `branch_manager`, `teacher` or `student`.

- <http://nimali.localhost:3000>: a solo maths tutor
- <http://brightpath.localhost:3000>: an institute with branches in three countries

To add organizations of your own, create a platform administrator, open the link it prints, and go to
<http://localhost:3000>:

```sh
docker compose run --rm migrate node dist/cli/main.js platform:invite --name "Your Name" --email you@example.com
```

## Guides

- [Hosting](docs/hosting.md): HTTPS, custom domains, sizes and more servers
- [Backups, upgrades and recovery](docs/recovery.md): nightly backups, new versions and a lost server
- [Platform administration](docs/platform.md): sign-up, organizations, plans and administrators
- [Courses](docs/courses.md): lessons, files, students, parents and who may do what
- [Classes](docs/classes.md): timetables, time zones, attendance, online meetings and announcements
- [Assignments, quizzes and exams](docs/assessments.md): questions, time limits, marking and grades
- [Fees and payments](docs/payments.md): invoices, coupons, bank slips, PayHere and refunds
- [Report cards, certificates and reports](docs/reports.md): terms, comments, analytics and spreadsheets
- [Messages](docs/messages.md): email, SMS, WhatsApp and their texts
- [Integrations](docs/integrations.md): Zoom, Google Meet, your own web address, the API and webhooks
- [Writing a plugin](docs/plugins.md): connect another service
- [Accounts and permissions](docs/accounts.md): signing in, roles and who can change whom
- [Architecture](docs/architecture.md): tenant isolation and module rules
- [Development](docs/development.md): run, test and change the code
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)

The API is described at `/api/docs` on a running server.

## Roadmap

1. **Foundation: built**
2. **Accounts and permissions: built**
3. **Tenants and platform administration: built**
4. **Courses, lessons and enrollment: built** (first usable version)
5. **Classes, timetables and attendance: built**
6. **Assignments, quizzes and exams: built**
7. **Payments and subscription plans: built**
8. **Communication, certificates and reports: built**
9. **Integrations and plugins: built**
10. **Release 1.0: built**

## License

[AGPL-3.0-or-later](LICENSE). You may use, change, host and charge for CodeROG LMS. If you change it
and let others use it over a network, you must offer them your changed source code.
