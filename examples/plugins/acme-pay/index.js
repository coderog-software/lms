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
