# Messages

CodeROG tells students, parents and staff about news by email, SMS and WhatsApp. Owners and
administrators set this up under **Messages**.

| Message                  | Who gets it                   | When                                                                           |
| ------------------------ | ----------------------------- | ------------------------------------------------------------------------------ |
| Announcement             | Everyone it is for            | A minute later, so a mistake can still be deleted                              |
| Absence                  | The student's parents         | 10 minutes after attendance is taken                                           |
| A task is marked         | The student and their parents | 10 minutes later, or when students see results                                 |
| New invoice              | The student and their parents | At once                                                                        |
| Reminder to pay          | The student and their parents | 3 days before the last day, after it, and a week later, between 9:00 and 18:00 |
| Payment received         | The student and their parents | At once                                                                        |
| A saved card was refused | The student and their parents | At once                                                                        |
| Report card, certificate | The student and their parents | When it is published or given                                                  |

Under **Settings** you choose which of these go out, and how. Under **Message texts** you can write your
own words in each language. Names in curly brackets, such as `{student}`, turn into the real values.

## How people choose

Each person chooses under **My account**. Email is on at the start; SMS and WhatsApp are off until the
person, or the office for them, adds a mobile number and turns them on. CodeROG doesn't check that a
number belongs to the person, so ask for it carefully.

A message arrives in the language that the person uses.

## Email

Whoever runs the server sets it up once for all organizations. See [Hosting](hosting.md#email).

## SMS

You need your own account at one of these services, and you pay it for each message:

- **[Notify.lk](https://www.notify.lk)** for numbers in Sri Lanka. Enter the user ID, the API key and your
  approved sender ID.
- **[Twilio](https://www.twilio.com)** for other countries. Enter the account SID, the auth token and your
  number or messaging service.

One SMS holds 160 English letters, but only 70 Sinhala, Tamil or Arabic ones. Longer texts cost more.

## WhatsApp

WhatsApp lets businesses start a conversation only with texts that it approved.

1. Set up a WhatsApp Business account at [Meta](https://developers.facebook.com/docs/whatsapp/cloud-api).
   Copy the phone number ID and a permanent access token.
2. Open **Message texts**. For each message and language you want, create a template in WhatsApp Manager
   with the name, language and text shown there. Use the category Utility.
3. When they are approved, enter the account under **Settings** and tick the approved languages.

If you change the text of an email later, change the template at WhatsApp too.

## Did it arrive?

**Messages**, **Sent** lists the last 180 days with the answer of the service. A failure that may pass,
such as a busy service, is tried again for about three hours. If a service doesn't answer, nobody knows
whether the message went out, so it is not sent a second time by itself. Choose **Send again** if you
want that.

Send yourself a test message under **Settings** after each change.

SMS and WhatsApp can be left out of a [plan](platform.md). Email is always included.
