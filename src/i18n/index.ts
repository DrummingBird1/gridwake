// Typed translation lookup. A missing Hebrew or English string is a type
// error, never a runtime fallback to the raw key.
import type { Language } from '../game/settings';
import { en, type MessageKey, type Messages } from './en';
import { he } from './he';

export type { MessageKey, Messages };
export type Params = Readonly<Record<string, string | number>>;
export type TextDirection = 'rtl' | 'ltr';

export const DICTIONARIES: Readonly<Record<Language, Messages>> = { en, he };

const PLACEHOLDER = /\{(\w+)\}/g;

export function placeholders(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER)].map((m) => m[1] ?? '').sort();
}

export function format(template: string, params?: Params): string {
  if (!params) return template;
  return template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}

export function directionOf(language: Language): TextDirection {
  return language === 'he' ? 'rtl' : 'ltr';
}

export class Translator {
  private language: Language;
  private readonly listeners = new Set<(language: Language) => void>();

  constructor(language: Language) {
    this.language = language;
  }

  get lang(): Language {
    return this.language;
  }

  get dir(): TextDirection {
    return directionOf(this.language);
  }

  t(key: MessageKey, params?: Params): string {
    return format(DICTIONARIES[this.language][key], params);
  }

  setLanguage(language: Language): void {
    if (language === this.language) return;
    this.language = language;
    for (const listener of this.listeners) listener(language);
  }

  onChange(listener: (language: Language) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Seconds as m:ss.t, using Western digits in both languages. */
export function formatDuration(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}
