# Writing a plugin

A plugin connects CodeROG LMS to a service that it doesn't know. It is one JavaScript object with a few
functions. It can do any of these:

| Part        | What it adds                                        |
| ----------- | --------------------------------------------------- |
| `meetings`  | Makes the online meeting of a class                 |
| `payments`  | Takes money for invoices                            |
| `sms`       | Sends SMS                                           |
| `questions` | Suggests quiz questions to teachers                 |
| `events`    | Does something when, for example, a payment arrives |

A plugin has no screens of its own. CodeROG makes the settings form, stores what each organization
enters, encrypts the secrets, and shows errors.

**Do you need one?** A plugin runs inside the server, so only the person who runs the server can install
it. A website, a report or another system usually needs only [the API and webhooks](integrations.md),
which every organization can use by itself.

## Your first plugin

You need Node.js 24 and this repository. No database is needed until the last step.

```sh
git clone https://github.com/coderog-software/lms.git
cd lms
corepack enable && pnpm install && pnpm build
```

Make a folder `plugins/hello` with two files. `plugins/hello/package.json`:

```json
{
  "name": "coderog-plugin-hello",
  "version": "1.0.0",
  "type": "module",
  "exports": "./index.js"
}
```

And `plugins/hello/index.js`:

```js
export default {
  apiVersion: 1,
  key: 'hello',
  name: 'Hello',
  description: 'Gives every class a room on our video server.',
  settings: [{ key: 'server', label: 'Server', type: 'text', required: true }],
  meetings: {
    async create({ settings }, { title }) {
      const id = crypto.randomUUID();
      return { id, joinUrl: `https://${settings.server}/${id}?title=${encodeURIComponent(title)}` };
    },
  },
};
```

Check it:

```sh
node apps/api/dist/cli/main.js plugins:check ./plugins/hello
```

This prints `hello: Hello can be used for meetings`, or a list of everything that is wrong. Then start
CodeROG with it, as [Development](development.md) describes, and `PLUGINS=./hello` and
`PLUGINS_PATH=../../plugins` in the environment. Sign in as an owner, open **Integrations**, and turn
Hello on. A class can now choose it under **Details of the class**.

## The object

| Property      |          |                                                                                             |
| ------------- | -------- | ------------------------------------------------------------------------------------------- |
| `apiVersion`  | required | `1`. It only goes up when old plugins would stop working                                    |
| `key`         | required | 2 to 50 lower-case letters, digits or `-`. Settings are stored under it, so never change it |
| `name`        | required | The name of the service                                                                     |
| `version`     |          | Yours, for your users                                                                       |
| `description` |          | One or two sentences about what it does                                                     |
| `dataNotice`  |          | Which data goes to whom. Owners read it before they turn the plugin on                      |
| `helpUrl`     |          | An `https://` page that explains how to get an account                                      |
| `settings`    |          | The form, see below                                                                         |
| `check`       |          | Tries the settings, see below                                                               |
| `connection`  |          | Signing in at the service with OAuth, see below                                             |

At least one of the five parts from the first table is also needed.

`description`, `dataNotice` and the `label` and `hint` of settings can be a text, or one text for each
language: `{ en: 'Shop number', si: '…', ta: '…', ar: '…' }`. English is needed, and is used where a
language is missing.

### Settings

Each organization fills in its own form. Each line of it has:

| Property   |                                                                                   |
| ---------- | --------------------------------------------------------------------------------- |
| `key`      | Letters and digits                                                                |
| `label`    | What people see                                                                   |
| `hint`     | More words below the field                                                        |
| `type`     | `text`, `secret` (encrypted, never shown again), `toggle` (yes or no) or `choice` |
| `required` | The plugin can't be turned on without it                                          |
| `options`  | For `choice`: `[{ value: 'a', label: 'First' }]`                                  |
| `pattern`  | For `text` and `secret`: a regular expression for the whole value                 |

### The account

Every function gets the account of one organization first:

```js
{ tenantId: '0199…', settings: { server: 'video.example.com' } }
```

`settings` holds what was entered, with secrets decrypted. One server works for many organizations at
the same time. **Never keep anything from an account in a variable outside of the function**, unless
`tenantId` is part of its key.

### `check(account)`

Runs when someone turns the plugin on or changes its settings. Throw an error to refuse them. Ask the
service for something harmless, so that a wrong password is noticed at once.

### Errors

Throw `new Error('…')` with words that help the person in front of the screen. They see your text. Never
put a secret or an address of your network into it.

### Time

A person waits for `create`, `checkout`, `hostUrl`, `suggest` and `check`. Give every request a limit,
such as `signal: AbortSignal.timeout(10_000)`.

## Meetings

A class has one meeting for all of its lessons. CodeROG asks for it once and decides who gets the
address, and when.

| Function                    |          |                                                                                                                          |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `create(account, request)`  | required | Returns `{ id, joinUrl }`. `joinUrl` starts with `https://` and stays the same                                           |
| `hostUrl(account, meeting)` |          | Returns where a teacher enters, if that is another address. Return `null` if the meeting is gone. A new one is made then |
| `remove(account, meeting)`  |          | The class is gone or meets elsewhere. Runs in the background, and again after an error                                   |

`request` is `{ title, timeZone, host }`. `host` is an email address if the class named another account of
the service, and otherwise `null`. It can only be named when the plugin has `hosts: true`.

## Payments

1. Someone chooses invoices and your service. CodeROG calls `checkout`.
2. The browser goes to the page that you return.
3. The service sends a message to `notifyUrl`. CodeROG gives it to `read`.
4. Only that message counts. That the browser came back says nothing about the money.

| Property                     |          |                                                                                                    |
| ---------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `currencies`                 | required | Codes of three letters, such as `['LKR']`                                                          |
| `origins`                    | required | Where your payment pages are, such as `['https://pay.example.com']`. The browser goes nowhere else |
| `checkout(account, request)` | required | Returns `{ url }`, or `{ url, fields }` to send `fields` there as a form                           |
| `read(account, notice)`      | required | Returns the message, or `null` if it is not genuine                                                |
| `sandbox(account)`           |          | Returns `true` while the account is only for testing. People see a note                            |

`request` has `orderId`, `title`, `amount`, `currency`, `payer` (`firstName`, `lastName`, `email`, `phone`,
`address`, `city`, `country`), `returnUrl`, `cancelUrl` and `notifyUrl`.

**An amount is a whole number of the smallest unit**, so 1,250.00 rupees are `125000`.

`notice` has `headers` with names in lower case, `rawBody` as it arrived, and `body`, which is taken apart
if it was JSON or a form. **Anyone can send a message to this address, so check its signature first.**

`read` returns `{ orderId, reference, outcome, currency, amount }`:

- `orderId` is the one from `request`.
- `reference` is the number at the service. The same number never counts twice, so messages may repeat.
- `outcome` is `pending`, `succeeded`, `failed` or `chargeback`, when a bank took the money back.

A complete example:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.acme-pay.example';

export default {
  apiVersion: 1,
  key: 'acme-pay',
  name: 'Acme Pay',
  description: 'Takes payments by card.',
  dataNotice: 'The name, email address and invoice of the person who pays go to Acme Pay.',
  settings: [
    { key: 'shop', label: 'Shop number', type: 'text', required: true, pattern: '[0-9]+' },
    { key: 'secret', label: 'Secret key', type: 'secret', required: true },
    { key: 'testing', label: 'Only for testing', type: 'toggle' },
  ],

  payments: {
    currencies: ['LKR', 'USD'],
    origins: ['https://pay.acme-pay.example'],
    sandbox: ({ settings }) => settings.testing === true,

    async checkout({ settings }, request) {
      const response = await fetch(`${API}/checkouts`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${settings.secret}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          shop: settings.shop,
          order: request.orderId,
          title: request.title,
          amount: request.amount,
          currency: request.currency,
          email: request.payer.email,
          back: request.returnUrl,
          cancel: request.cancelUrl,
          notify: request.notifyUrl,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      // This text is shown to the person who wanted to pay.
      if (!response.ok) throw new Error('Acme Pay did not accept this payment');
      const { page } = await response.json();
      return { url: page };
    },

    read({ settings }, { headers, rawBody, body }) {
      const expected = createHmac('sha256', settings.secret).update(rawBody).digest();
      const given = Buffer.from(headers['x-acme-signature'] ?? '', 'hex');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

      const outcome = { paid: 'succeeded', declined: 'failed', disputed: 'chargeback' }[body.state];
      if (!outcome) return null;
      return {
        orderId: body.order,
        reference: body.id,
        outcome,
        currency: body.currency,
        amount: body.amount,
      };
    },
  },
};
```

## SMS

`send(account, { to, text })` sends one message and returns its number at the service, or `''`. `to` looks
like `+94771234567`. The organization chooses the plugin under **Messages**, **Settings**.

If it throws, the message is not sent again, because nobody knows whether it went out. Set `retry` to
`true` on the error only if it certainly did not. Then it is tried again for about three hours.

## Events

`types` lists the [events](integrations.md#events) you want. `handle(account, { id, type, data })` runs in
the background for each one. `data` holds only ids.

An event can come twice, or in another order. Its `id` stays the same. After an error it is tried
again, up to five times.

An example with SMS and events:

```js
async function call({ settings }, path, body) {
  const response = await fetch(`https://api.acme-notify.example/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${settings.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const error = new Error(`Acme Notify answered ${response.status}`);
    // Too many requests: nothing was sent, so the same SMS can go out later.
    error.retry = response.status === 429;
    throw error;
  }
  return response.json();
}

export default {
  apiVersion: 1,
  key: 'acme-notify',
  name: 'Acme Notify',
  description: {
    en: 'Sends SMS, and tells the office when a payment arrives.',
    si: 'SMS යවයි, ගෙවීමක් ලැබුණු විට කාර්යාලයට දන්වයි.',
  },
  dataNotice: 'Phone numbers and the text of each SMS go to Acme Notify.',
  settings: [
    { key: 'token', label: 'Access token', type: 'secret', required: true },
    { key: 'officePhone', label: 'Phone of the office', type: 'text', pattern: '\\+[0-9]{8,15}' },
  ],

  // Runs when someone turns the plugin on. An error keeps it off, and its text is shown.
  async check(account) {
    await call(account, 'ping', {});
  },

  sms: {
    async send(account, { to, text }) {
      const { id } = await call(account, 'sms', { to, text });
      return id;
    },
  },

  events: {
    types: ['payment.received'],
    async handle(account, event) {
      const to = account.settings.officePhone;
      if (!to) return;
      // The same event can come twice. The service sends one SMS for each key.
      await call(account, 'sms', { to, text: 'A payment arrived.', key: event.id });
    },
  },
};
```

## Quiz questions

`suggest(account, request)` returns a list of questions. `request` is `{ material, courseTitle, count, kinds,
language }`. `material` is a topic or a text, and `kinds` lists the kinds that the teacher wants:

```js
[
  {
    kind: 'single', // or 'multiple', with more than one correct option
    text: 'What is 2 + 2?',
    options: [
      { text: '4', correct: true },
      { text: '5', correct: false },
    ],
    explanation: 'Two and two make four.',
  },
  { kind: 'true_false', text: '7 is a prime number', correct: true },
  { kind: 'short', text: 'What is the capital of France?', accepted: ['Paris'] },
];
```

The teacher sees them and adds the good ones. Questions that don't fit the rules of quizzes are left out.
`packages/plugin-ai-questions` in this repository is a complete example.

## Signing in at a service

Some services want a person to sign in once and allow access, which is called OAuth. Add `connection`:

- `start(account, { redirectUrl, state })` returns the address of the page where people allow it. That
  page has to come back to `redirectUrl` with `code` and `state`. CodeROG checks `state`.
- `finish(account, { code, redirectUrl })` changes the code into something lasting. It returns
  `{ secrets: { refreshToken: '…' }, accountName: 'office@example.com' }`.

`secrets` are encrypted, and are part of `account.settings` from then on. The screen shows `accountName` and
the `redirectUrl` that has to be entered at the service. If someone changes another text or secret in the
settings, they have to connect again. `apps/api/src/modules/integrations/builtin/google-meet.ts` is an
example.

## More data

A plugin gets only what these functions receive. If it needs more, such as the name of a student, let
the organization create an [API key](integrations.md#api-keys) and enter it as a `secret` setting. The API
then checks each request as usual. Don't connect to the database: its tables can change with every
version, and a mistake there can show one organization the data of another.

## TypeScript

The package `@coderog/plugin-sdk` in `packages/plugin-sdk` has all types, with comments.

```ts
import { definePlugin } from '@coderog/plugin-sdk';

export default definePlugin({ apiVersion: 1, key: 'hello', name: 'Hello' /* … */ });
```

Build to JavaScript, and let `exports` in `package.json` point to the result. `checkPlugin(plugin)` from
the same package returns the list of problems, for your own tests.

## Installing a plugin

> A plugin runs with all rights of the server. It can read every secret and every organization. Install
> only code that you have read or whose author you trust.

With Docker, put the plugin into the folder `plugins` next to `compose.yaml`. If it needs other packages, run
`npm install --omit=dev` in its folder. Then list it in `.env`, with commas between several:

```sh
PLUGINS=./hello,./acme-pay
```

```sh
docker compose run --rm app node dist/cli/main.js plugins:check
docker compose up -d
```

`./hello` is a folder in `plugins`. A name without `./` is a package that is installed there, or one that
comes with CodeROG, such as `@coderog/plugin-ai-questions`. The server doesn't start with a broken plugin,
and `docker compose logs app` says why. Restart the server after changing a plugin.

Each organization then finds the plugin under **Integrations**, turned off. On a platform with
[plans](platform.md), its plan has to include integrations.

## License

CodeROG LMS is under the AGPL. A plugin runs as a part of it, so if you give your plugin to others or let
them use it over a network, its license has to be compatible, such as AGPL-3.0-or-later or MIT. A program
that only uses the API or webhooks can have any license.
