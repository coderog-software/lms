import { fromDecimal, toDecimal } from '@coderog/contracts';
import { neverLeft } from '../../../http/outbound.js';
import type {
  AutomaticGateway,
  ChargeAnswer,
  ChargeRequest,
  RefundAnswer,
  RefundRequest,
} from './gateway.js';

export interface PayhereApiAccount {
  /** https://www.payhere.lk or its sandbox. */
  origin: string;
  appId: string;
  appSecret: string;
}

/** Nothing happened at PayHere, because it does not accept this account or cannot be reached. */
class AccountProblem extends Error {}
/** Nobody knows whether PayHere did it. */
class NoAnswer extends Error {}

interface Answer {
  status: number;
  /** Their own result, which is not the one of HTTP. */
  result: number | null;
  message: string;
  data: unknown;
}

const TIMEOUT_MS = 30_000;
/** Access keys work for ten minutes. They are kept in memory until shortly before that. */
const keys = new Map<string, { key: string; until: number }>();

/**
 * The part of PayHere that servers talk to. It has no way to repeat a request safely, so every answer
 * is sorted into: done, refused, never begun, or not known.
 * https://support.payhere.lk/api-&-mobile-sdk/charging-api
 */
export function payhereApi(
  account: PayhereApiAccount,
): Pick<AutomaticGateway, 'charge' | 'find' | 'refund' | 'check'> {
  return {
    async charge(request: ChargeRequest): Promise<ChargeAnswer> {
      return attempt(async () => {
        const answer = await call(account, 'payment/charge', {
          type: 'PAYMENT',
          order_id: request.orderId,
          items: request.title,
          currency: request.currency,
          amount: Number(toDecimal(request.amount, request.currency)),
          customer_token: request.token,
          notify_url: request.notifyUrl,
        });
        const data = record(answer.data);
        const reference = idOf(data.payment_id);
        switch (Number(data.status_code ?? NaN)) {
          case 2:
            // Anything else than what we asked for is for a person to look at.
            if (
              !reference ||
              data.order_id !== request.orderId ||
              data.currency !== request.currency ||
              amountOf(data) !== request.amount
            ) {
              return { state: 'unknown', reason: 'PayHere answered about another payment' };
            }
            return {
              state: 'succeeded',
              reference,
              currency: request.currency,
              amount: request.amount,
            };
          case 0:
            return { state: 'unknown', reason: answer.message || 'The payment is still pending' };
          case -1:
          case -2:
            return { state: 'refused', reason: textOf(data.status_message) || answer.message };
        }
        if (answer.result === -1 || answer.result === -2) {
          return { state: 'refused', reason: answer.message };
        }
        return { state: 'unknown', reason: answer.message || `PayHere answered ${answer.status}` };
      });
    },

    async find(orderId: string): Promise<ChargeAnswer | { state: 'none' }> {
      return attempt(async () => {
        const answer = await call(
          account,
          `payment/search?order_id=${encodeURIComponent(orderId)}`,
        );
        if (answer.result === -1) return { state: 'none' };
        const found = (Array.isArray(answer.data) ? answer.data : [])
          .map(record)
          .find((item) => item.order_id === orderId);
        const reference = idOf(found?.payment_id);
        const amount = found ? amountOf(found) : null;
        if (answer.result !== 1 || !found || !reference || !amount) {
          return { state: 'unknown', reason: answer.message };
        }
        return { state: 'succeeded', reference, currency: textOf(found.currency), amount };
      });
    },

    async refund({ reference, amount, currency, reason }: RefundRequest): Promise<RefundAnswer> {
      return attempt(async () => {
        const answer = await call(account, 'payment/refund', {
          payment_id: reference,
          description: reason,
          // Without an amount they pay back everything.
          ...(amount !== null && { amount: toDecimal(amount, currency) }),
        });
        if (answer.result === 1) return { state: 'done', reference: idOf(answer.data) };
        if (answer.result !== null) return { state: 'refused', reason: answer.message };
        return { state: 'unknown', reason: `PayHere answered ${answer.status}` };
      });
    },

    /** Asks for a payment that does not exist. That needs the same rights as everything else. */
    async check(): Promise<string> {
      keys.delete(cacheKey(account));
      const answer = await this.find('connection-test');
      return answer.state === 'none' || answer.state === 'succeeded' ? '' : answer.reason;
    },
  };
}

async function attempt<T>(
  work: () => Promise<T>,
): Promise<T | { state: 'account' | 'unknown'; reason: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AccountProblem) return { state: 'account', reason: error.message };
    if (error instanceof NoAnswer) return { state: 'unknown', reason: error.message };
    throw error;
  }
}

async function call(account: PayhereApiAccount, path: string, body?: object): Promise<Answer> {
  for (let again = false; ; again = true) {
    const response = await send(`${account.origin}/merchant/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${await accessKey(account)}`,
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    const { status, json } = response;
    if (json.error === 'invalid_token') {
      // Refused before anything happened, so a new key and the same request are safe.
      keys.delete(cacheKey(account));
      if (!again) continue;
      throw new AccountProblem('PayHere does not accept our access key');
    }
    const message = textOf(json.msg).slice(0, 200);
    const result = typeof json.status === 'number' ? json.status : null;
    if (status === 429) throw new AccountProblem('PayHere is busy');
    if (
      status === 401 ||
      status === 403 ||
      (result === -2 && /authenti|domain|denied|permission/i.test(message))
    ) {
      throw new AccountProblem(message || `PayHere answered ${status}`);
    }
    if (status >= 500) throw new NoAnswer(message || `PayHere answered ${status}`);
    return { status, result, message, data: json.data };
  }
}

async function accessKey(account: PayhereApiAccount): Promise<string> {
  const cached = keys.get(cacheKey(account));
  if (cached && cached.until > Date.now()) return cached.key;
  let answer: Awaited<ReturnType<typeof send>>;
  try {
    answer = await send(`${account.origin}/merchant/v1/oauth/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${account.appId}:${account.appSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
  } catch (error) {
    // Without a key nothing else was asked for.
    if (error instanceof NoAnswer) throw new AccountProblem(error.message);
    throw error;
  }
  const key = textOf(answer.json.access_token);
  if (!key) {
    throw new AccountProblem(
      answer.status >= 500
        ? `PayHere answered ${answer.status}`
        : 'PayHere does not accept the App ID and App Secret',
    );
  }
  const seconds = Number(answer.json.expires_in) || 0;
  keys.set(cacheKey(account), { key, until: Date.now() + (seconds - 60) * 1000 });
  return key;
}

async function send(
  url: string,
  init: RequestInit,
): Promise<{ status: number; json: Record<string, unknown> }> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch (error) {
    if (neverLeft(error)) throw new AccountProblem('PayHere cannot be reached');
    throw new NoAnswer('PayHere did not answer');
  }
  try {
    return { status: response.status, json: record(JSON.parse(text)) };
  } catch {
    return { status: response.status, json: {} };
  }
}

const cacheKey = ({ origin, appId, appSecret }: PayhereApiAccount) =>
  JSON.stringify([origin, appId, appSecret]);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
/** Their numbers come as numbers in answers, and as text in messages. */
const idOf = (value: unknown): string =>
  typeof value === 'number' || typeof value === 'string' ? String(value) : '';
const amountOf = ({ amount, currency }: Record<string, unknown>): number | null =>
  /^[A-Z]{3}$/.test(textOf(currency)) && (typeof amount === 'number' || typeof amount === 'string')
    ? fromDecimal(
        typeof amount === 'number' ? amount.toFixed(2) : amount.replaceAll(',', ''),
        textOf(currency),
      )
    : null;
