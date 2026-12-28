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

/** Monday first, with the numbers that the timetable uses. */
export function weekdays(language: string): [number, string][] {
  const format = new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' });
  // 1 January 2024 was a Monday.
  return [1, 2, 3, 4, 5, 6, 7].map((day) => [day, format.format(Date.UTC(2024, 0, day))]);
}

/** What a clock in this time zone shows, in the form that date and time fields need. */
export function wallClock(iso: string, timeZone?: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** Midnight at the start of the week, on this computer's clock. `day` is a date such as 2027-03-02. */
export function startOfWeek(day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const start = new Date(year, month - 1, date);
  start.setDate(date - ((start.getDay() + 6) % 7));
  return start;
}

export function addDays(day: Date, days: number): Date {
  const other = new Date(day);
  other.setDate(day.getDate() + days);
  return other;
}

/** The city is what people know a time zone by. */
export const zoneName = (timeZone: string) =>
  (timeZone.split('/').at(-1) ?? timeZone).replaceAll('_', ' ');
