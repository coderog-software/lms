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
| See plans and what was paid              | Yes            | Yes         |
| Change plans and give them               | No             | Yes         |
| Delete a suspended organization          | No             | Yes         |
| Read the platform's activity log         | No             | Yes         |

These accounts are separate from the accounts of organizations. They always need two-factor login,
and end after 2 hours without use or after 12 hours. They show how many people an organization has,
but not who they are, and give no way to sign in to it.

## Sign-up

Sign-up is closed at first. A super admin opens it under **Settings**. It needs
[email](hosting.md#email), because nothing is created until the person opens the link they receive. The
new organization is at `<address>.BASE_DOMAIN`, so point `*.BASE_DOMAIN` at the server.

`PLATFORM_NAME` in `.env` changes the name of the platform's site.

## Plans

A plan sets a price, the most people, the most space for files, and whether assignments, fees and
online payments are included. Without plans, nothing is limited.

1. Add your plans under **Plans**.
2. Under **Settings**, choose the plan of new organizations and how many days they are free.
3. When an organization has paid you, open it, go to **Change or renew**, and enter the new date and
   the amount. The platform doesn't collect this money by itself.

After the last paid day an organization has some more days, 14 at first. Its owner sees a warning. After
that nothing new can be added until you renew it. The same happens when a limit is reached. Nothing is
closed or deleted in either case: students go on with their lessons and exams, and can still pay.

## Suspending

Suspending closes a site for everyone and pauses its background work. Nothing is deleted. With several
servers it can take up to 30 seconds. The note is visible to platform administrators only.

## Deleting

An owner can [delete their organization](accounts.md#delete-the-organization) without you. A super
admin can also delete one that is suspended: open it, go to **Delete the organization** and type its
name. It happens after 30 days, and you can cancel it until then. The owner gets no message from this, so
tell them. If they want their data first, open the site again so that they can download it.

Deleting removes everything the organization had, including its uploaded files. What stays:

- What it paid you, under its name, and a line in the platform's activity log.
- Your backups. They still contain it until you delete them, so keep them only as long as you need.
  If you restore one from before the deletion, the organization is back, and you must delete it again.
- Meetings that were made at Zoom or Google.

Its web address becomes free, so someone else can take it.
