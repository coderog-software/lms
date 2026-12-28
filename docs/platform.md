# Platform administration

In `multi` mode, the platform has its own site at `BASE_DOMAIN`. Visitors can sign up there, and
platform administrators sign in with **Administration**. In `single` mode it doesn't exist.

## The first administrator

```sh
docker compose run --rm migrate node dist/cli/main.js platform:invite --name "Your Name" --email you@example.com
```

Open the link it prints, choose a password and set up two-factor login. Run it again for a new link
if every super admin is locked out of their password. If you lose your phone, use a recovery code or
ask another super admin, so it helps to have two.

## Roles

|                                          | Platform admin | Super admin |
| ---------------------------------------- | -------------- | ----------- |
| See totals and the list of organizations | Yes            | Yes         |
| Add, suspend and reopen organizations    | Yes            | Yes         |
| Manage administrators                    | No             | Yes         |
| Open or close sign-up                    | No             | Yes         |
| Read the platform's activity log         | No             | Yes         |

These accounts are separate from the accounts of organizations. They always need two-factor login,
and end after 2 hours without use or after 12 hours. They show how many people an organization has,
but not who they are, and give no way to sign in to it.

## Sign-up

Sign-up is closed at first. A super admin opens it under **Settings**. It needs
[email](hosting.md#email), because nothing is created until the person opens the link they receive. The
new organization is at `<address>.BASE_DOMAIN`, so point `*.BASE_DOMAIN` at the server.

`PLATFORM_NAME` in `.env` changes the name of the platform's site.

## Suspending

Suspending closes a site for everyone and pauses its background work. Nothing is deleted. With several
servers it can take up to 30 seconds. The note is visible to platform administrators only.
