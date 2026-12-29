import { readdirSync, readFileSync } from 'node:fs';
import {
  AUDIT_ACTIONS,
  chooseLocale,
  EVENT_TYPES,
  FEATURES,
  LOCALES,
  PERMISSIONS,
  PLATFORM_AUDIT_ACTIONS,
  PRESET_ROLE_KEYS,
  videoEmbedUrl,
} from '@coderog/contracts';
import { describe, expect, it } from 'vitest';
import { readableTextOn } from '../src/color';
import { addDays, countries, startOfWeek, wallClock, weekdays } from '../src/intl';
import { moveLesson, moveModule } from '../src/outline';
import { suggestSlug } from '../src/platform/slug';

const dir = new URL('../src/locales/', import.meta.url);
const read = (name: string) =>
  JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as Record<string, string>;

describe('translations', () => {
  it('exist for every language', () => {
    expect(readdirSync(dir).sort()).toEqual(
      Object.keys(LOCALES)
        .map((code) => `${code}.json`)
        .sort(),
    );
  });

  it.each(Object.keys(LOCALES))('%s has every text and placeholder', (code) => {
    const english = read('en.json');
    const translated = read(`${code}.json`);
    const placeholders = (text = '') => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
    expect(Object.keys(translated).sort()).toEqual(Object.keys(english).sort());
    for (const [key, text] of Object.entries(english)) {
      expect(translated[key]?.trim(), key).toBeTruthy();
      expect(placeholders(translated[key]), key).toEqual(placeholders(text));
    }
  });
});

describe('texts for values from the server', () => {
  const english = read('en.json');
  it.each([
    ['permission', PERMISSIONS],
    ['role', PRESET_ROLE_KEYS],
    ['audit', AUDIT_ACTIONS],
    ['audit', PLATFORM_AUDIT_ACTIONS],
    ['event', EVENT_TYPES],
    ['feature', FEATURES],
  ])('name every %s', (group, values) => {
    expect(values.filter((value) => !english[`${group}.${value}`])).toEqual([]);
  });

  it('explain every error that people can meet', () => {
    const code = [
      'announcements',
      'assessments',
      'domains',
      'integrations',
      'webhooks',
      'files',
      'finance',
      'messages',
      'reports',
      'audit',
      'plans',
      'classes',
      'courses',
      'identity',
      'organization',
      'platform',
    ]
      .map((module) => new URL(`../../api/src/modules/${module}/`, import.meta.url))
      .flatMap((dir) =>
        readdirSync(dir, { recursive: true, encoding: 'utf8' })
          .filter((name) => name.endsWith('.ts'))
          .map((name) => readFileSync(new URL(name, dir), 'utf8')),
      )
      .join('');
    const errors = [
      ...code.matchAll(/ProblemException\(\s*\d{3},\s*'(\w+)'/g),
      ...code.matchAll(/^\s+\w+: \[\s*'([a-z_]+)',/gm),
    ].map((match) => match[1]!);
    expect(errors.length).toBeGreaterThan(20);
    // Only programs that use an API key get these.
    const forPrograms = [
      'invalid_api_key',
      'not_for_api_keys',
      'api_key_read_only',
      'too_many_requests',
    ];
    const missing = errors.filter((error) => !english[`error.${error}`]);
    expect(missing.filter((error) => !forPrograms.includes(error))).toEqual([]);
  });
});

describe('chooseLocale', () => {
  const enabled = ['en', 'si', 'ar'] as const;
  it.each([
    [{ chosen: 'ar', acceptLanguage: 'si' }, 'ar'],
    [{ chosen: 'ta', acceptLanguage: 'si' }, 'si'],
    [{ acceptLanguage: 'fr, en;q=0.4, ar-SA;q=0.8' }, 'ar'],
    [{ acceptLanguage: 'si;q=0' }, 'en'],
    [{ chosen: '__proto__' }, 'en'],
    [{}, 'en'],
  ])('%j gives %s', (input, expected) => {
    expect(chooseLocale({ ...input, enabled, fallback: 'en' })).toBe(expected);
  });
});

describe('readableTextOn', () => {
  it.each([
    ['#ffffff', '#000000'],
    ['#fde047', '#000000'],
    ['#0f766e', '#ffffff'],
    ['#000000', '#ffffff'],
  ])('%s', (background, text) => expect(readableTextOn(background)).toBe(text));
});

describe('suggestSlug', () => {
  it.each([
    ['Nimali Maths Classes', 'nimali-maths-classes'],
    ["Zoë's  Écoles!", 'zoes-ecoles'],
    ['නිමාලි', ''],
    [`${'a'.repeat(39)} b`, 'a'.repeat(39)],
  ])('%s', (name, slug) => expect(suggestSlug(name)).toBe(slug));
});

describe('countries', () => {
  const list = new Map(countries('en'));
  it('has today’s countries only', () => {
    expect(list.get('LK')).toBe('Sri Lanka');
    expect(list.size).toBeGreaterThan(230);
    for (const code of ['SU', 'UK', 'DD', 'EU', 'ZZ']) expect(list.has(code), code).toBe(false);
  });
});

describe('dates and times', () => {
  it('names the days from Monday', () => {
    expect(weekdays('en')[0]).toEqual([1, 'Monday']);
    expect(weekdays('ar')[6]).toEqual([7, 'الأحد']);
  });

  it.each([
    ['Asia/Colombo', '2027-03-28', '05:45'],
    ['Europe/London', '2027-03-28', '00:15'],
    ['America/New_York', '2027-03-27', '20:15'],
  ])('reads the clock in %s', (zone, date, time) => {
    expect(wallClock('2027-03-28T00:15:00Z', zone)).toEqual({ date, time });
  });

  it('starts the week on Monday, also when the clocks change in it', () => {
    for (const day of ['2027-03-22', '2027-03-25', '2027-03-28']) {
      expect(wallClock(startOfWeek(day).toISOString())).toEqual({
        date: '2027-03-22',
        time: '00:00',
      });
    }
    const next = addDays(startOfWeek('2027-03-28'), 7);
    expect(wallClock(next.toISOString())).toEqual({ date: '2027-03-29', time: '00:00' });
  });
});

describe('the order of a course', () => {
  const lesson = (id: string) => ({ id, title: id, published: true });
  const course = [
    { id: 'A', title: 'A', lessons: [lesson('1'), lesson('2')] },
    { id: 'B', title: 'B', lessons: [lesson('3')] },
  ];
  const shape = (modules: typeof course) =>
    modules.map(({ id, lessons }) => id + lessons.map((l) => l.id).join('')).join(' ');

  it.each([
    ['1', 1, 'A21 B3'],
    ['2', 1, 'A1 B23'],
    ['3', -1, 'A123 B'],
    ['1', -1, 'A12 B3'],
    ['3', 1, 'A12 B3'],
    ['missing', 1, 'A12 B3'],
  ] as const)('moves lesson %s by %i', (id, by, expected) => {
    expect(shape(moveLesson(course, id, by))).toBe(expected);
  });

  it('moves sections', () => {
    expect(shape(moveModule(course, 'A', 1))).toBe('B3 A12');
    expect(shape(moveModule(course, 'A', -1))).toBe('A12 B3');
  });
});

describe('videoEmbedUrl', () => {
  const youtube = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', youtube],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', youtube],
    ['https://m.youtube.com/shorts/dQw4w9WgXcQ', youtube],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', youtube],
    ['https://vimeo.com/76979871', 'https://player.vimeo.com/video/76979871'],
    ['https://vimeo.com/76979871/ab12cd', 'https://player.vimeo.com/video/76979871?h=ab12cd'],
    ['https://www.youtube.com/@channel', null],
    ['https://youtube.com.example.org/watch?v=dQw4w9WgXcQ', null],
    ['javascript:alert(1)', null],
    ['not a link', null],
  ])('%s', (link, expected) => expect(videoEmbedUrl(link)).toBe(expected));
});
