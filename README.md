# CodeROG LMS

An open-source learning management system for one tutor, or for a network of institutes in several
countries. One installation can host many organizations (tenants), each with its own data, branding
and web address.

> **Status: early development.** The foundation is built: tenant isolation, branches, four
> languages and Docker hosting. There is no sign-in and there are no courses yet, so don't use it
> with real students. See the [roadmap](#roadmap).

## Try it

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

```sh
git clone https://github.com/coderog-software/lms.git
cd lms
./setup.sh                      # creates .env with random passwords
docker compose up -d --build
```

Open <http://localhost:3000>. To change the name, language, time zone or colour, edit `.env` before
the first start.

### Try many organizations on one server

Set `TENANCY_MODE=multi` in `.env`, then:

```sh
docker compose up -d --build
docker compose run --rm migrate node dist/cli/main.js demo:seed
```

- <http://nimali.localhost:3000>: a solo maths tutor
- <http://brightpath.localhost:3000>: an institute with branches in three countries

## Guides

- [Hosting](docs/hosting.md): HTTPS, custom domains, more servers, backups and upgrades
- [Architecture](docs/architecture.md): tenant isolation and module rules
- [Development](docs/development.md): run, test and change the code
- [Contributing](CONTRIBUTING.md) and [security reports](SECURITY.md)

The API is described at `/api/docs` on a running server.

## Roadmap

1. **Foundation: built**
2. Accounts and permissions
3. Tenants and platform administration
4. Courses, lessons and enrollment (first usable release)
5. Classes, timetables and attendance
6. Assignments, quizzes and exams
7. Payments and subscription plans
8. Communication, certificates and reports
9. Integrations and plugins
10. Release 1.0

## License

[AGPL-3.0-or-later](LICENSE). You may use, change, host and charge for CodeROG LMS. If you change it
and let others use it over a network, you must offer them your changed source code.
