/** Every interface language CodeROG ships. Add one here and in apps/web/src/locales. */
export const LOCALES = {
  en: { name: 'English', direction: 'ltr' },
  si: { name: 'සිංහල', direction: 'ltr' },
  ta: { name: 'தமிழ்', direction: 'ltr' },
  ar: { name: 'العربية', direction: 'rtl' },
} as const satisfies Record<string, { name: string; direction: 'ltr' | 'rtl' }>;

export type Locale = keyof typeof LOCALES;

export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: string): value is Locale {
  return Object.hasOwn(LOCALES, value);
}

/**
 * Picks the interface language: the visitor's own choice first, then their
 * browser's languages, then the tenant's default.
 */
export function chooseLocale(input: {
  chosen?: string | undefined;
  acceptLanguage?: string | undefined;
  enabled: readonly Locale[];
  fallback: Locale;
}): Locale {
  const { chosen, acceptLanguage = '', enabled, fallback } = input;
  if (chosen && isLocale(chosen) && enabled.includes(chosen)) return chosen;

  const preferred = acceptLanguage
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.trim().split(';');
      const quality = params.find((p) => p.trim().startsWith('q='));
      return {
        language: tag.toLowerCase().split('-')[0] ?? '',
        quality: quality ? Number(quality.trim().slice(2)) : 1,
      };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality);

  for (const { language } of preferred) {
    if (isLocale(language) && enabled.includes(language)) return language;
  }
  return fallback;
}
