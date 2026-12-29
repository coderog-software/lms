import type { Account, Plugin } from '@coderog/plugin-sdk';
import { callService, ServiceError, textOf } from './http.js';

const SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';

async function token(
  { settings }: Account,
  grant: Record<string, string>,
): Promise<Record<string, unknown>> {
  const { ok, status, data } = await callService('Google', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: String(settings.clientId),
      client_secret: String(settings.clientSecret),
      ...grant,
    }),
  });
  if (!ok) {
    const reason = textOf(data.error_description) || textOf(data.error) || String(status);
    throw new ServiceError(
      data.error === 'invalid_grant'
        ? 'Google ended the connection. Connect it again'
        : `Google: ${reason}`,
    );
  }
  return data;
}

/** The email address in an id token. It came straight from Google, so nobody could change it. */
function emailOf(idToken: string): string {
  try {
    const part = Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString();
    return textOf((JSON.parse(part) as { email?: unknown }).email);
  } catch {
    return '';
  }
}

/** https://developers.google.com/workspace/meet/api/guides/manage-meeting-spaces */
export const googleMeet: Plugin = {
  apiVersion: 1,
  key: 'google-meet',
  name: 'Google Meet',
  description: {
    en: 'Makes one lasting Google Meet room for each class. Students join from the timetable.',
    si: 'සෑම පන්තියකටම ස්ථිර Google Meet කාමරයක් සාදයි. සිසුන් කාලසටහනෙන් එක් වෙයි.',
    ta: 'ஒவ்வொரு வகுப்புக்கும் ஒரு நிரந்தர Google Meet அறையை உருவாக்கும். மாணவர்கள் கால அட்டவணையிலிருந்து இணைவார்கள்.',
    ar: 'ينشئ غرفة Google Meet دائمة لكل صف. ينضم الطلاب من الجدول.',
  },
  dataNotice: {
    en: 'Google receives no names from this system. Whatever people do in a meeting is at Google.',
    si: 'මෙම පද්ධතියෙන් Google වෙත නම් නොයයි. රැස්වීමක සිදුවන සියල්ල Google වෙත ඇත.',
    ta: 'இந்த அமைப்பிலிருந்து Google-க்குப் பெயர்கள் அனுப்பப்படாது. கூட்டத்தில் நடப்பவை Google-இல் இருக்கும்.',
    ar: 'لا يتلقى Google أي أسماء من هذا النظام. ويوجد لدى Google كل ما يجري في الاجتماع.',
  },
  helpUrl: 'https://developers.google.com/workspace/meet/api/guides/overview',
  settings: [
    { key: 'clientId', label: 'Client ID', type: 'text', required: true },
    { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
    {
      key: 'open',
      label: {
        en: 'Let students in without asking the teacher',
        si: 'ගුරුවරයාගෙන් නොවිමසා සිසුන්ට ඇතුළු වීමට ඉඩ දෙන්න',
        ta: 'ஆசிரியரிடம் கேட்காமல் மாணவர்களை அனுமதிக்கவும்',
        ar: 'السماح للطلاب بالدخول دون سؤال المعلم',
      },
      hint: {
        en: 'Then everyone who has the address can enter. Applies to rooms that are made from now on.',
        si: 'එවිට ලිපිනය ඇති ඕනෑම අයෙකුට ඇතුළු විය හැකිය. මෙතැන් සිට සාදන කාමරවලට අදාළ වේ.',
        ta: 'அப்போது முகவரி உள்ள எவரும் நுழையலாம். இனி உருவாக்கப்படும் அறைகளுக்குப் பொருந்தும்.',
        ar: 'عندها يمكن لكل من لديه العنوان الدخول. ينطبق على الغرف التي تُنشأ من الآن.',
      },
      type: 'toggle',
    },
  ],
  connection: {
    start({ settings }, { redirectUrl, state }) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: String(settings.clientId),
        redirect_uri: redirectUrl,
        response_type: 'code',
        scope: `openid email ${SCOPE}`,
        // Without both of these Google gives no lasting access.
        access_type: 'offline',
        prompt: 'consent',
        state,
      }).toString();
      return url.href;
    },
    async finish(account, { code, redirectUrl }) {
      const data = await token(account, {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUrl,
      });
      const refreshToken = textOf(data.refresh_token);
      // People can untick a permission on Google's page.
      if (!refreshToken || !textOf(data.scope).split(' ').includes(SCOPE)) {
        throw new ServiceError('Allow Google Meet on the page of Google');
      }
      return { secrets: { refreshToken }, accountName: emailOf(textOf(data.id_token)) };
    },
  },
  meetings: {
    async create(account) {
      const { refreshToken } = account.settings as Record<string, string>;
      const access = await token(account, {
        grant_type: 'refresh_token',
        refresh_token: refreshToken!,
      });
      const { ok, status, data } = await callService(
        'Google',
        'https://meet.googleapis.com/v2/spaces',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${textOf(access.access_token)}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(account.settings.open ? { config: { accessType: 'OPEN' } } : {}),
        },
      );
      const [id, joinUrl] = [textOf(data.name), textOf(data.meetingUri)];
      if (!ok || !id) {
        const error = data.error as { message?: string } | undefined;
        throw new ServiceError(`Google: ${error?.message ?? status}`);
      }
      return { id, joinUrl };
    },
  },
};
