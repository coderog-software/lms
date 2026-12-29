import { createHash } from 'node:crypto';
import type { Account, Meeting, Plugin } from '@coderog/plugin-sdk';
import { LRUCache } from 'lru-cache';
import { callService, ServiceError, textOf } from './http.js';

const API = 'https://api.zoom.us/v2';
/** Tokens last an hour. A little less, so that one never ends on the way. */
const tokens = new LRUCache<string, string>({ max: 5_000, ttl: 50 * 60_000 });
const WRITE_SCOPES = ['meeting:write:meeting:admin', 'meeting:write:admin'];

/** https://developers.zoom.us/docs/internal-apps/s2s-oauth/ */
async function newToken({ settings }: Account): Promise<{ token: string; scopes: string[] }> {
  const { accountId, clientId, clientSecret } = settings as Record<string, string>;
  const { ok, status, data } = await callService('Zoom', 'https://zoom.us/oauth/token', {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
    },
    body: new URLSearchParams({ grant_type: 'account_credentials', account_id: accountId! }),
  });
  const token = textOf(data.access_token);
  if (!ok || !token) {
    throw new ServiceError(
      `Zoom did not accept the account: ${textOf(data.reason) || textOf(data.error) || status}`,
    );
  }
  return { token, scopes: textOf(data.scope).split(' ') };
}

async function call(account: Account, method: string, path: string, body?: object) {
  const key = createHash('sha256')
    .update(JSON.stringify([account.tenantId, account.settings]))
    .digest('hex');
  let token = tokens.get(key);
  if (!token) {
    ({ token } = await newToken(account));
    tokens.set(key, token);
  }
  const answer = await callService('Zoom', `${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  // For example after someone changed the app at Zoom. The next call gets a new one.
  if (answer.status === 401) tokens.delete(key);
  return answer;
}

const failed = ({ status, data }: { status: number; data: Record<string, unknown> }) =>
  new ServiceError(`Zoom: ${textOf(data.message) || status}`);

export const zoom: Plugin = {
  apiVersion: 1,
  key: 'zoom',
  name: 'Zoom',
  description: {
    en: 'Makes one lasting Zoom meeting for each class. Students join from the timetable.',
    si: 'සෑම පන්තියකටම ස්ථිර Zoom රැස්වීමක් සාදයි. සිසුන් කාලසටහනෙන් එක් වෙයි.',
    ta: 'ஒவ்வொரு வகுப்புக்கும் ஒரு நிரந்தர Zoom கூட்டத்தை உருவாக்கும். மாணவர்கள் கால அட்டவணையிலிருந்து இணைவார்கள்.',
    ar: 'ينشئ اجتماع Zoom دائمًا لكل صف. ينضم الطلاب من الجدول.',
  },
  dataNotice: {
    en: 'Zoom receives the names of your classes. Whatever people do in a meeting is also at Zoom.',
    si: 'ඔබේ පන්තිවල නම් Zoom වෙත යයි. රැස්වීමක සිදුවන සියල්ල ද Zoom වෙත ඇත.',
    ta: 'உங்கள் வகுப்புகளின் பெயர்கள் Zoom-க்கு அனுப்பப்படும். கூட்டத்தில் நடப்பவையும் Zoom-இல் இருக்கும்.',
    ar: 'يتلقى Zoom أسماء صفوفك. كما يوجد لدى Zoom كل ما يجري في الاجتماع.',
  },
  helpUrl: 'https://developers.zoom.us/docs/internal-apps/s2s-oauth/',
  settings: [
    { key: 'accountId', label: 'Account ID', type: 'text', required: true },
    { key: 'clientId', label: 'Client ID', type: 'text', required: true },
    { key: 'clientSecret', label: 'Client secret', type: 'secret', required: true },
    {
      key: 'host',
      label: {
        en: 'Email of the Zoom user who holds the lessons',
        si: 'පාඩම් පවත්වන Zoom පරිශීලකයාගේ ඊමේල්',
        ta: 'பாடங்களை நடத்தும் Zoom பயனரின் மின்னஞ்சல்',
        ar: 'البريد الإلكتروني لمستخدم Zoom الذي يقدم الدروس',
      },
      hint: {
        en: 'One Zoom user can hold one meeting at a time. A class can name another user.',
        si: 'එක් Zoom පරිශීලකයෙකුට එකවර එක් රැස්වීමක් පැවැත්විය හැකිය. පන්තියකට වෙනත් පරිශීලකයෙකු නම් කළ හැකිය.',
        ta: 'ஒரு Zoom பயனர் ஒரே நேரத்தில் ஒரு கூட்டத்தை நடத்தலாம். ஒரு வகுப்பு வேறு பயனரைக் குறிப்பிடலாம்.',
        ar: 'يمكن لمستخدم Zoom واحد عقد اجتماع واحد في كل مرة. ويمكن للصف تحديد مستخدم آخر.',
      },
      type: 'text',
      required: true,
      pattern: '[^@\\s]+@[^@\\s]+',
    },
  ],
  async check(account) {
    const { scopes } = await newToken(account);
    if (!scopes.some((scope) => WRITE_SCOPES.includes(scope))) {
      throw new ServiceError(`Add the scope ${WRITE_SCOPES[0]} to the app at Zoom`);
    }
  },
  meetings: {
    hosts: true,
    async create(account, { title, timeZone, host }) {
      const user = encodeURIComponent(host ?? String(account.settings.host));
      const answer = await call(account, 'POST', `/users/${user}/meetings`, {
        topic: title.slice(0, 200),
        // Again and again at no fixed time, so one meeting serves every lesson.
        type: 3,
        timezone: timeZone,
        settings: { waiting_room: true, join_before_host: false },
      });
      const id = Number(answer.data.id);
      if (!answer.ok || !id) throw failed(answer);
      return { id: String(id), joinUrl: textOf(answer.data.join_url) };
    },
    // This address makes whoever opens it the host, and it only works for a short time.
    async hostUrl(account, meeting: Meeting) {
      const answer = await call(account, 'GET', `/meetings/${encodeURIComponent(meeting.id)}`);
      if (answer.status === 404) return null;
      if (!answer.ok) throw failed(answer);
      return textOf(answer.data.start_url) || meeting.joinUrl;
    },
    async remove(account, meeting) {
      const answer = await call(account, 'DELETE', `/meetings/${encodeURIComponent(meeting.id)}`);
      if (!answer.ok && answer.status !== 404) throw failed(answer);
    },
  },
};
