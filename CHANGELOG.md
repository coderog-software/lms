# Changelog

Read this before an [upgrade](docs/recovery.md#upgrade). Versions follow
[Semantic Versioning](https://semver.org): only a new first number can ask you to change something.

## 1.2.0

- Uploads can be checked for viruses with ClamAV. It needs about 1 GB of memory more, so it is off until you
  add it. See [Virus scanning](docs/hosting.md#virus-scanning).
- A file can no longer be replaced after it was checked. Before, someone who called the API directly could do
  that for an hour with files in S3, and so get around the check of the file type.
- With S3, new files first arrive under a name that ends in `.upload`. Uploads that are under way during the
  upgrade have to be started again.
- A fee can close the lessons of its course until it is paid, or once the payment is late. You can give
  single students more time. It is off until you choose it for a fee. See
  [Close lessons until a fee is paid](docs/payments.md#close-lessons-until-a-fee-is-paid).
- Families can save a card that pays the monthly fees by itself, through PayHere. See
  [Automatic payment](docs/payments.md#automatic-payment).
- The office can pay an online payment back through PayHere without leaving CodeROG.
- Both need an API key from PayHere, and were tested only with an imitation of PayHere, never with a real
  account. Try them in the sandbox first.
- Fixed: PayHere settings could not be saved without typing the merchant secret again.

## 1.1.0

- Owners can download all data of their organization in one ZIP file. See
  [Download all data](docs/accounts.md#download-all-data).
- Owners, and super admins of the platform, can delete an organization. It happens after 30 days and
  can be cancelled until then. See [Delete the organization](docs/accounts.md#delete-the-organization).

## 1.0.0

The first stable version.

- Organizations with branches, people, 12 roles and permissions of their own
- A platform site for sign-up, plans and administration of many organizations
- Courses with lessons, videos, files and progress
- Classes with a weekly timetable, time zones, attendance and online meetings
- Assignments, question banks, quizzes and timed exams that survive a lost connection
- Fees, invoices, coupons, bank slips, online payments through PayHere, and refunds
- News by email, SMS and WhatsApp; report cards, certificates and analytics
- Zoom, Google Meet, own web addresses, API keys, webhooks and plugins
- English, Sinhala, Tamil and Arabic
- Backups that can be tested, restore, and a database on its own server with a standby

### Not finished

- PayHere, Notify.lk, Twilio, WhatsApp, Zoom, Google Meet and the AI plugin were tested only with
  imitations of these services, never with real accounts. Try yours before you depend on it.
- Native speakers have not reviewed the Sinhala, Tamil and Arabic texts.
- An organization can be closed, but not yet deleted or exported as a whole. Version 1.1.0 can.
- Uploads are not checked for viruses.

### If you installed it before this version

Run `./setup.sh` once. See [Upgrade](docs/recovery.md#upgrade).
