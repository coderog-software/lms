import type { Locale } from '@coderog/contracts';
import { NotSent, post, reason } from './http.js';

const API = 'https://graph.facebook.com/v26.0';

/** Names of languages at WhatsApp. */
export const WHATSAPP_LANGUAGES: Record<Locale, string> = {
  en: 'en',
  si: 'si_LK',
  ta: 'ta',
  ar: 'ar',
};

/**
 * A template message. An organization may only start a conversation with a text that WhatsApp has
 * approved, so only the values in it are ours.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
 */
export async function sendWhatsapp(
  { phoneNumberId }: { phoneNumberId: string },
  token: string,
  message: { to: string; template: string; language: string; params: string[] },
): Promise<string> {
  const { ok, status, data } = await post(`${API}/${phoneNumberId}/messages`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: message.to,
      type: 'template',
      template: {
        name: message.template,
        language: { code: message.language },
        ...(message.params.length > 0 && {
          components: [
            {
              type: 'body',
              parameters: message.params.map((text) => ({ type: 'text', text })),
            },
          ],
        }),
      },
    }),
  });
  if (!ok) {
    const error = data.error as { message?: string } | undefined;
    throw new NotSent(reason(status, error?.message), false);
  }
  const [sent] = (data.messages ?? []) as { id?: string }[];
  return sent?.id ?? '';
}
