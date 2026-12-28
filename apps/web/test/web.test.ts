import { readdirSync, readFileSync } from 'node:fs';
import { chooseLocale, LOCALES } from '@coderog/contracts';
import { describe, expect, it } from 'vitest';
import { readableTextOn } from '../src/color';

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
