# Integrations

Owners and administrators connect CodeROG to other services under **Integrations**. On a platform with
[plans](platform.md), the plan has to include integrations.

## Zoom

CodeROG makes one lasting Zoom meeting for each class that chooses Zoom. Students enter through a
waiting room, and teachers enter as the host.

You need a Zoom account in which you may create apps.

1. Open the [Zoom App Marketplace](https://marketplace.zoom.us), and choose **Develop**, **Build App**,
   **Server-to-Server OAuth app**.
2. Under **Scopes**, add `meeting:write:meeting:admin`, `meeting:read:meeting:admin` and
   `meeting:delete:meeting:admin`.
3. Activate the app. Copy the account ID, the client ID and the client secret to CodeROG.
4. Enter the email address of the Zoom user who holds the lessons.

One Zoom user can hold only one meeting at a time. If classes overlap, enter another Zoom user in the
details of the class. On free Zoom accounts, meetings end after a time that Zoom sets.

If someone deletes a meeting at Zoom, CodeROG makes a new one when the teacher joins.

## Google Meet

CodeROG makes one lasting Google Meet room for each class that chooses it. The rooms belong to the Google
account that you connect.

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and turn on the
   **Google Meet REST API**.
2. Set up the consent screen. With Google Workspace, choose **Internal**. Otherwise choose **External** and
   publish the app: while it is in testing, Google ends the connection after 7 days. Google shows a
   warning for an app that it did not verify.
3. Create an OAuth client of the type **Web application**. Add the return address that CodeROG shows
   under **Integrations**, **Google Meet**.
4. Copy the client ID and the client secret to CodeROG, save, and choose **Connect**.

The teacher should join with the same Google account, to let students in. Or choose that students enter
without asking. Then everyone who has the address can enter. A room that nobody uses for a year stops
working: choose another place for the class, and then Google Meet again.

## Help with quiz questions

Teachers can get suggestions for quiz questions from Claude, an AI model by Anthropic. It is off until two
people agree:

1. The person who runs the server adds `@coderog/plugin-ai-questions` to `PLUGINS`. See
   [Hosting](hosting.md#plugins).
2. An owner or administrator turns it on under **Integrations** with a key from the
   [Claude Console](https://platform.claude.com). Anthropic bills each use of the key.

The topic or text that a teacher enters and the title of the course go to Anthropic. Nothing about
students does. The teacher reads each suggestion and adds the good ones, because an AI model can be wrong.
Each teacher can ask 30 times an hour. The model chosen at the start needs an account where Anthropic
may keep requests for 30 days. If yours keeps nothing, choose Claude Opus 5.5.

## Your own web address

On a platform with many organizations, each has an address such as `sunrise.example.com`. To use your own:

1. Under **Integrations**, **Web addresses**, add the name, such as `learn.sunrise.lk`.
2. At the company that manages your domain, add the TXT record that CodeROG shows. It proves that the
   name is yours.
3. There, also add a CNAME record from your name to the address that CodeROG shows. For a name without
   anything in front, such as `sunrise.lk`, most companies need an A record instead. Ask whoever runs the
   server for its number.
4. Choose **Check**. New records can take some hours.

The first visit gets the certificate for `https://`. The old address goes on working. Choose which one is
used in emails and messages. People sign in separately at each address.

If you run the server for a single organization, set `BASE_DOMAIN` instead. See
[Hosting](hosting.md#https-and-your-own-address).

## API keys

Every screen of CodeROG uses its API, and other programs can too. `/api/docs` on your own address
describes each request.

1. Under **Integrations**, **API keys**, create a key. Choose as few rights as possible, and only reading if that
   is enough.
2. Copy the key. It is shown only once.
3. Send it with each request:

```sh
curl https://classes.example.com/api/v1/courses \
  -H "Authorization: Bearer crog_…"
```

- A key acts for the person who created it. It never does more than that person may at the moment, and
  stops when their account is turned off. The activity log names the key.
- A key can't sign people in, manage roles, keys, webhooks or integrations, or change how money arrives.
- Each request belongs to one organization, the one whose address you call.
- A key can make 600 requests a minute on each server. After that the answer is `429` with a `Retry-After`
  header.
- An error has a status, and a `code` that doesn't change, such as `invalid_input`. `title` is for people.
- Lists have `items` and often `nextCursor`. Send it as `cursor` to get the next part.
- An amount of money is a whole number of the smallest unit, such as cents.
- Never put a key into a web page or an app. Everyone who uses it could read it.

`/api/v1` stays compatible: new fields can appear, so ignore those you don't know.

## Webhooks

A webhook tells another program about news, so that it doesn't have to ask all the time. Under
**Integrations**, **Webhooks**, enter an `https://` address and choose the events. CodeROG sends a `POST`:

```json
{
  "type": "payment.received",
  "timestamp": "2026-12-29T08:30:00.000Z",
  "data": { "paymentId": "0199…", "studentId": "0199…" }
}
```

It holds only ids. Ask the API for the rest.

### Check the signature

Anyone can send something to your address, so check each request. Webhooks follow
[Standard Webhooks](https://www.standardwebhooks.com), which has ready-made libraries for many languages.
Without one, in Node.js:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

/** `body` is the text as it arrived, before JSON.parse. */
function isGenuine(headers, body, secret) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.replace('whsec_', ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  const given = headers['webhook-signature'] ?? '';
  return given.split(' ').some((one) => {
    const [a, b] = [Buffer.from(one), Buffer.from(`v1,${expected}`)];
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
```

### Answer

- Answer with a status from 200 to 299 within 10 seconds, and do slow work afterwards.
- Otherwise CodeROG tries again: after 5 seconds, 5 minutes, 30 minutes, 2 hours, and then less often for
  about three days.
- An event can come twice, or in another order. `webhook-id` stays the same, so remember it.
- `410` turns the webhook off. So do three days without a single success.

**What was sent** shows the last 30 days, and can send an event again.

### Events

| Event                                          | `data`                                                  |
| ---------------------------------------------- | ------------------------------------------------------- |
| `person.created`                               | `personId`                                              |
| `person.updated`                               | `personId`                                              |
| `enrollment.added`, `enrollment.removed`       | `courseId`, `studentId`                                 |
| `class.student_added`, `class.student_removed` | `classId`, `studentId`                                  |
| `session.changed`                              | `sessionId`, `classId`, `change`                        |
| `attendance.recorded`                          | `sessionId`, `classId`                                  |
| `assessment.published`                         | `assessmentId`, `courseId`, `classId`                   |
| `submission.submitted`, `submission.marked`    | `submissionId`, `assessmentId`, `studentId`             |
| `invoice.created`                              | `invoiceId`, `studentId`                                |
| `payment.received`                             | `paymentId`, `studentId`                                |
| `payment.refunded`                             | `paymentId`, `studentId`, `kind` (refund or chargeback) |
| `announcement.published`                       | `announcementId`                                        |
| `report_cards.published`                       | `termId`                                                |
| `certificate.issued`                           | `certificateId`, `courseId`, `studentId`                |

## Plugins

If no API request or webhook does what you need, a developer can [write a plugin](plugins.md).
