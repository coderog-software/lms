import { createHash, timingSafeEqual } from 'node:crypto';
import { fromDecimal, toDecimal } from '@coderog/contracts';
import type { CheckoutRequest, GatewayAccount, GatewayMessage, PaymentGateway } from './gateway.js';
import { payhereApi } from './payhere-api.js';

export interface PayhereAccountSettings {
  merchantId: string;
  sandbox: boolean;
  /** Of an API key, for saved cards and refunds. */
  appId?: string;
}

const LIVE = 'https://www.payhere.lk';
const SANDBOX = 'https://sandbox.payhere.lk';

const OUTCOMES: Record<string, GatewayMessage['outcome']> = {
  '2': 'succeeded',
  '0': 'pending',
  '-1': 'failed',
  '-2': 'failed',
  '-3': 'chargeback',
};

/** MD5 is what PayHere asks for. The secret at the end of the text is what protects it. */
const md5 = (text: string) => createHash('md5').update(text).digest('hex').toUpperCase();

const originOf = (sandbox: boolean) => (sandbox ? SANDBOX : LIVE);
/** What PayHere signs for when a card is saved without an amount. */
const SAVING: Record<string, string> = { LKR: '10.00', USD: '0.51' };

/** The form that opens a page of PayHere. Its hash covers this amount. */
function form(
  request: Omit<CheckoutRequest, 'amount'>,
  account: GatewayAccount,
  amount: string,
): Record<string, string> {
  const { merchantId } = account.settings as unknown as PayhereAccountSettings;
  const { payer } = request;
  return {
    merchant_id: merchantId,
    return_url: request.returnUrl,
    cancel_url: request.cancelUrl,
    notify_url: request.notifyUrl,
    order_id: request.orderId,
    items: request.title,
    currency: request.currency,
    first_name: payer.firstName,
    last_name: payer.lastName,
    email: payer.email,
    phone: payer.phone,
    address: payer.address,
    city: payer.city,
    country: payer.country,
    hash: md5(merchantId + request.orderId + amount + request.currency + md5(account.secret)),
  };
}

/** https://support.payhere.lk/api-&-mobile-sdk/checkout-api */
export const payhere: PaymentGateway = {
  key: 'payhere',
  currencies: ['LKR', 'USD'],
  origins: [LIVE, SANDBOX],

  checkout(request: CheckoutRequest, account: GatewayAccount) {
    const { sandbox } = account.settings as unknown as PayhereAccountSettings;
    const amount = toDecimal(request.amount, request.currency);
    return {
      url: `${originOf(sandbox)}/pay/checkout`,
      fields: { ...form(request, account, amount), amount },
    };
  },

  read(body, account) {
    const { merchantId } = account.settings as unknown as PayhereAccountSettings;
    const field = (name: string) => (typeof body[name] === 'string' ? body[name] : '');
    const orderId = field('order_id');
    const amountText = field('payhere_amount');
    const currency = field('payhere_currency');
    const status = field('status_code');
    const expected = md5(
      merchantId + orderId + amountText + currency + status + md5(account.secret),
    );
    if (field('merchant_id') !== merchantId || !same(field('md5sig'), expected)) return null;

    const outcome = OUTCOMES[status];
    const amount = /^[A-Z]{3}$/.test(currency) ? fromDecimal(amountText, currency) : null;
    if (!outcome || amount === null) return null;
    return { orderId, reference: field('payment_id'), outcome, currency, amount };
  },

  automatic(account) {
    const { merchantId, sandbox, appId } = account.settings as unknown as PayhereAccountSettings;
    if (!appId || !account.apiSecret) return null;
    const origin = originOf(sandbox);
    return {
      ...payhereApi({ origin, appId, appSecret: account.apiSecret }),
      account: `${merchantId}${sandbox ? ' (test)' : ''}`,
      /** https://support.payhere.lk/api-&-mobile-sdk/preapproval-api */
      saveCard: (request) => ({
        url: `${origin}/pay/preapprove`,
        fields: form(request, account, SAVING[request.currency] ?? SAVING.USD!),
      }),
      readCard(body) {
        // Signed in the same way as the message about a payment.
        const message = payhere.read(body, account);
        if (!message || message.outcome === 'chargeback') return null;
        const text = (name: string) => (typeof body[name] === 'string' ? body[name] : '');
        const token = text('customer_token');
        if (message.outcome === 'succeeded' && !token) return null;
        return {
          orderId: message.orderId,
          outcome: message.outcome,
          token,
          brand: text('method').slice(0, 30),
          last4: /\d{4}$/.exec(text('card_no'))?.[0] ?? '',
        };
      },
    };
  },
};

function same(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given.toUpperCase()), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}
