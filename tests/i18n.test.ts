import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../src/game/settings';
import { DICTIONARIES, directionOf, format, formatDuration, placeholders, Translator } from '../src/i18n';
import { en, type MessageKey } from '../src/i18n/en';

const keys = Object.keys(en) as MessageKey[];

describe('dictionaries', () => {
  it.each(LANGUAGES)('%s has exactly the English key set', (language) => {
    expect(Object.keys(DICTIONARIES[language]).sort()).toEqual([...keys].sort());
  });

  it.each(LANGUAGES)('%s has no empty strings', (language) => {
    for (const key of keys) expect(DICTIONARIES[language][key].trim(), key).not.toBe('');
  });

  it.each(LANGUAGES)('%s uses the same placeholders as English', (language) => {
    for (const key of keys) expect(placeholders(DICTIONARIES[language][key]), key).toEqual(placeholders(en[key]));
  });

  it('Hebrew strings are actually Hebrew (outside names and key labels)', () => {
    const latinOnly = new Set<MessageKey>([
      'app.title',
      'menu.otherLanguage',
      'settings.percent',
      'save.noBest',
      'hud.health',
      'dialogue.speaker',
      'field.ammo',
      'shift.under.ok',
      // Names, and a format-only line.
      'credits.title',
      'codex.aria.title',
      'codex.helios.title',
      'codex.noga.title',
      'achievements.line.locked',
      'about.bySolvaris',
    ]);
    for (const key of keys) {
      if (latinOnly.has(key)) continue;
      expect(DICTIONARIES.he[key], key).toMatch(/[֐-׿]/);
    }
  });
});

describe('Translator', () => {
  it('switches language, direction and notifies', () => {
    const tr = new Translator('en');
    const seen: string[] = [];
    tr.onChange((l) => seen.push(l));
    expect(tr.dir).toBe('ltr');
    tr.setLanguage('he');
    tr.setLanguage('he');
    expect(tr.dir).toBe('rtl');
    expect(tr.t('menu.arena')).toBe(DICTIONARIES.he['menu.arena']);
    expect(seen).toEqual(['he']);
  });

  it('fills placeholders', () => {
    const tr = new Translator('en');
    expect(tr.t('hud.beacons', { lit: 2, total: 6 })).toBe('Beacons 2/6');
    expect(format('{a} and {a} but {b}', { a: 'x' })).toBe('x and x but {b}');
  });

  it('maps languages to text direction', () => {
    expect(directionOf('he')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
  });

  it('formats durations the same in both languages', () => {
    expect(formatDuration(0)).toBe('0:00.0');
    expect(formatDuration(65.25)).toBe('1:05.3');
    expect(formatDuration(9.94)).toBe('0:09.9');
  });
});
