import { readdirSync, readFileSync } from 'node:fs';
import {
  AUDIT_ACTIONS,
  chooseLocale,
  LOCALES,
  PERMISSIONS,
  PLATFORM_AUDIT_ACTIONS,
  PRESET_ROLE_KEYS,
} from '@coderog/contracts';
import { describe, expect, it } from 'vitest';
import { readableTextOn } from '../src/color';
import { countries } from '../src/intl';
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
  ])('name every %s', (group, values) => {
    expect(values.filter((value) => !english[`${group}.${value}`])).toEqual([]);
  });

  it('explain every error that people can meet', () => {
    const code = ['identity', 'organization', 'platform']
      .map((module) => new URL(`../../api/src/modules/${module}/`, import.meta.url))
      .flatMap((dir) => readdirSync(dir).map((name) => readFileSync(new URL(name, dir), 'utf8')))
      .join('');
    const errors = [
      ...code.matchAll(/ProblemException\(\s*\d{3},\s*'(\w+)'/g),
      ...code.matchAll(/^\s+\w+: \[\s*'(\w+)',/gm),
    ].map((match) => match[1]!);
    expect(errors.length).toBeGreaterThan(20);
    expect(errors.filter((error) => !english[`error.${error}`])).toEqual([]);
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
