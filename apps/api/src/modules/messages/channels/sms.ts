import type { SmsInput } from '@coderog/contracts';
import { NotSent, post, reason } from './http.js';

type SettingsOf<P extends SmsInput['provider']> = Omit<
  Extract<SmsInput, { provider: P }>,
  'enabled' | 'secret' | 'provider'
>;
interface Sms {
  to: string;
  text: string;
}
type Send<S> = (settings: S, secret: string, sms: Sms) => Promise<string>;

/** https://developer.notify.lk/api-endpoints */
const notifylk: Send<SettingsOf<'notifylk'>> = async (settings, secret, { to, text }) => {
  const body = new URLSearchParams({
    user_id: settings.userId,
    api_key: secret,
    sender_id: settings.senderId,
    to: to.slice(1),
    message: text,
  });
  if (!isPlain(text)) body.set('type', 'unicode');
  const { status, data } = await post('https://app.notify.lk/api/v1/send', { body });
  if (data.status !== 'success') {
    throw new NotSent(reason(status, data.errors ?? data.message ?? data.data), false);
  }
  return '';
};

/** https://www.twilio.com/docs/messaging/api/message-resource */
const twilio: Send<SettingsOf<'twilio'>> = async (settings, secret, { to, text }) => {
  const { accountSid, sender } = settings;
  const { ok, status, data } = await post(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      headers: {
        authorization: `Basic ${Buffer.from(`${accountSid}:${secret}`).toString('base64')}`,
      },
      body: new URLSearchParams({
        To: to,
        [/^MG[0-9a-f]{32}$/i.test(sender) ? 'MessagingServiceSid' : 'From']: sender,
        Body: text,
      }),
    },
  );
  if (!ok) throw new NotSent(reason(status, data.message), false);
  return typeof data.sid === 'string' ? data.sid : '';
};

export const SMS_SENDERS = { notifylk, twilio } as unknown as Record<
  string,
  Send<Record<string, unknown>> | undefined
>;

/** Simple Latin text costs less, because more of it fits into one SMS. */
const isPlain = (text: string) => /^[\n\r\x20-\x7e£¥èéùìòÇØøÅåÆæßÉÄÖÑÜäöñüà¡¿§]*$/.test(text);
