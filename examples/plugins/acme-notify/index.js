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
