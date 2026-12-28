/** Lists that every browser already knows, in the reader's language. */

/** Time zones, with `current` even if this browser uses another name for it. */
export function timeZones(current: string): string[] {
  const zones = Intl.supportedValuesOf('timeZone');
  return !current || zones.includes(current) ? zones : [current, ...zones];
}

export function currencies(language: string): [string, string][] {
  const names = new Intl.DisplayNames(language, { type: 'currency' });
  return sortByName(
    Intl.supportedValuesOf('currency').map((code) => [code, `${names.of(code) ?? ''} (${code})`]),
    language,
  );
}

const NOT_COUNTRIES = new Set(['EU', 'EZ', 'QO', 'UN', 'XA', 'XB', 'ZZ']);

export function countries(language: string): [string, string][] {
  const names = new Intl.DisplayNames(language, { type: 'region', fallback: 'none' });
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const found = letters
    .flatMap((first) => letters.map((second) => first + second))
    // Old codes, such as SU, turn into another one.
    .filter((code) => Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`)
    .flatMap((code): [string, string][] => {
      const name = NOT_COUNTRIES.has(code) ? undefined : names.of(code);
      return name ? [[code, name]] : [];
    });
  return sortByName(found, language);
}

const sortByName = (items: [string, string][], language: string) =>
  items.sort(([, a], [, b]) => a.localeCompare(b, language));
