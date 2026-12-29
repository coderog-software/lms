# Accounts and permissions

## Accounts

An account belongs to one organization. Someone who studies at two has two accounts. People sign in
with an email address, a username or a student number. Accounts are turned off, not deleted.

| Protection       | How it works                                                                       |
| ---------------- | ---------------------------------------------------------------------------------- |
| Passwords        | Argon2id, at least 10 characters, common ones refused                              |
| Guessing         | 10 wrong tries in 15 minutes for each name and address, with wider limits above it |
| Sessions         | End after 7 days without use or after 30 days; each device can be signed out       |
| Two-factor login | Codes from an authenticator app, plus 10 recovery codes; can be required for staff |
| One-time links   | 1 hour for a reset, 72 hours for an invitation; using one signs out every device   |
| Other websites   | Changes are refused unless they come from the organization's own address           |

## Roles

A role is a set of permissions. It applies to the whole organization, or to one country, region or
branch and everything below it. A person can have several roles.

| Role                          | People      | Give roles | Custom roles, log, sign-in rules |
| ----------------------------- | ----------- | ---------- | -------------------------------- |
| Owner, Administrator          | See, change | Yes        | Yes                              |
| Branch manager, Support staff | See, change | Yes        | See roles only                   |
| Academic coordinator          | See         | No         | See roles only                   |
| Accountant                    | See         | No         | No                               |
| Teacher, Assistant teacher    | No          | No         | No                               |
| Student, Parent               | No          | No         | No                               |

What these roles may do with courses is in [Courses](courses.md), with classes in
[Classes](classes.md), with exams in [Assignments, quizzes and exams](assessments.md), with money in
[Fees and payments](payments.md), and with report cards in [Reports](reports.md). Only owners and
administrators set up [messages](messages.md). An owner or
administrator can also create custom roles. Only owners and administrators can change the organization's settings, logo and branches.

The people who run the whole platform have separate accounts. See
[Platform administration](platform.md).

## Who can change whom

- Nobody can give a permission that they don't have themselves, in that place.
- Nobody can change the account of someone who can do more than they can.
- Someone limited to a branch sees only people with a role there, and can change only people whose
  roles are all there.
- Only an owner can make another owner. The last active owner can't be removed or turned off.
- A changed role takes effect on the person's next click.

## Activity log

Sign-ins and changes are recorded together with the change itself. The application's database user
can add to the log but can't change or delete it.

## Download all data

An owner can take everything out under **Settings**, with their password. The ZIP file holds:

- `data`: every table as JSON, exactly as it is stored
- `spreadsheets`: the same tables as CSV, for Excel and similar programs
- `files`: every uploaded file, under its own name, and the logo
- `README.txt`: what is what

Passwords, sessions, API keys and the keys of payment and message services are not in it. The file
can't be loaded into CodeROG again. For that, the person who runs the server uses a
[backup](recovery.md). The activity log shows who downloaded the data.

## Delete the organization

An owner can do this under **Settings** with their password and the name of the organization. It happens
after 30 days. Until then everything goes on as before, a notice is shown to the people who manage the
organization, and any owner can cancel it. If the server sends email, all owners get a message at once and
again 3 days before.

Then all people, courses, results, invoices and files are gone for good. Your country may ask you
to keep invoices for some years, so download all data first. What stays with the operator of the server
is listed under [Deleting](platform.md#deleting).

This exists only on a server with many organizations. With one organization, remove the installation.

## Code

`packages/contracts/src/permissions.ts` lists the permissions and preset roles. The rules above are in
`apps/api/src/modules/identity/delegation.ts`, and `permissions.test.ts` and `people.test.ts` try to
break them. People use a session cookie, and other systems an [API key](integrations.md#api-keys).
