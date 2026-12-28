import { currencyDigits, type Locale, LOCALES } from '@coderog/contracts';
import { frame } from './texts.js';

export interface Formatter {
  /** A moment, as the date in the organization. */
  date: (moment: Date) => string;
  /** A date such as 2027-03-31. */
  day: (day: string) => string;
  money: (amount: number, currency: string) => string;
}

export function formatter(locale: Locale, timeZone: string): Formatter {
  const date = (moment: Date, zone: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: zone }).format(moment);
  return {
    date: (moment) => date(moment, timeZone),
    day: (day) => date(new Date(`${day}T12:00:00Z`), 'UTC'),
    money: (amount, currency) =>
      new Intl.NumberFormat(locale, { style: 'currency', currency }).format(
        amount / 10 ** currencyDigits(currency),
      ),
  };
}

/** Puts values into a text, once: a value that looks like a placeholder stays as it is. */
export const fill = (text: string, values: Record<string, string>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : whole,
  );

export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
export function shorten(text: string, max: number): string {
  const letters = [...oneLine(text)];
  return letters.length > max
    ? `${letters
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : letters.join('');
}
export const shortValues = (values: Record<string, string>, max: number) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      name === 'link' ? value : shorten(value, max),
    ]),
  );

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The same email with the organization's colour. A line with only the link becomes a button. */
export function toHtml(
  { subject, body, link, locale }: { subject: string; body: string; link: string; locale: Locale },
  { organization, color, onColor }: { organization: string; color: string; onColor: string },
): string {
  const { why, open } = frame(locale);
  const parts = body
    .split(/\n{2,}/)
    .map((part) =>
      part.trim() === link
        ? `<p style="margin:24px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:${color};color:${onColor};text-decoration:none;font-weight:600">${escapeHtml(open)}</a></p>`
        : `<p style="margin:0 0 16px">${escapeHtml(part).replaceAll('\n', '<br>')}</p>`,
    );
  return `<!doctype html>
<html lang="${locale}" dir="${LOCALES[locale].direction}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f4f4f5;color:#18181b;font:16px/1.6 system-ui,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:28px;background:#ffffff;border-radius:12px;border-top:4px solid ${color}">
<p style="margin:0 0 20px;font-weight:700">${escapeHtml(organization)}</p>
${parts.join('\n')}
</div>
<p style="max-width:560px;margin:16px auto 0;font-size:13px;color:#52525b">${escapeHtml(why)}</p>
</body>
</html>`;
}

/** Black or white, whichever is easier to read on this colour. */
export function readableOn(color: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= (light + 0.05) / 0.05 ? '#ffffff' : '#000000';
}
