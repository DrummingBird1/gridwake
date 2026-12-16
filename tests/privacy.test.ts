// Keeps PRIVACY.md and the in-game privacy text true: the game sends nothing
// and stores only through src/save. If a test here fails, update the texts
// (PRIVACY.md, PRIVACY.he.md, `about.*` in both languages) with the change.
import { describe, expect, it } from 'vitest';

const raw = import.meta.glob(['../src/**/*.{ts,css}', '../index.html'], { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;
const files = Object.entries(raw).map(([path, text]) => [path.replace(/^\.\.\//, ''), text] as const);
const using = (pattern: RegExp): string[] => files.filter(([, text]) => pattern.test(text)).map(([file]) => file);

const NETWORK = /\bfetch\s*\(|XMLHttpRequest|WebSocket|WebTransport|sendBeacon|EventSource|RTCPeerConnection|serviceWorker/;
const OTHER_STORAGE = /document\.cookie|cookieStore|sessionStorage|indexedDB/;
const ALLOWED_URLS = ['http://www.w3.org/2000/svg', 'https://solvaris-website.pages.dev/projects/gridwake/'];

describe('what the privacy text promises', () => {
  it('reads the game sources', () => {
    expect(files.map(([file]) => file)).toEqual(expect.arrayContaining(['index.html', 'src/main.ts', 'src/ui/styles.css']));
  });

  it('the game makes no network requests of its own', () => {
    expect(using(NETWORK)).toEqual([]);
  });

  it('no cookies or other storage, and localStorage only in src/save', () => {
    expect(using(OTHER_STORAGE)).toEqual([]);
    expect(using(/localStorage\b(?=\s*[.;[])|\.setItem\(/).filter((file) => !file.startsWith('src/save/'))).toEqual([]);
  });

  it('the only web address is the by Solvaris link', () => {
    const urls = files.flatMap(([, text]) => text.match(/(?:https?|wss?):\/\/[^\s'"`)<]+/g) ?? []);
    expect([...new Set(urls)].sort()).toEqual([...ALLOWED_URLS].sort());
  });
});
