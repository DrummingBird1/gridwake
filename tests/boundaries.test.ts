import { describe, expect, it } from 'vitest';
import { checkBoundaries, importsOf, resolveImport } from './support/boundaries';

const raw = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;
const sources = Object.fromEntries(Object.entries(raw).map(([path, text]) => [path.replace(/^\.\.\//, ''), text]));

describe('import boundaries in src/', () => {
  it('found the source files', () => {
    const files = Object.keys(sources);
    expect(files).toContain('src/main.ts');
    expect(files.some((f) => f.startsWith('src/core/'))).toBe(true);
    expect(files.some((f) => /^src\/modes\/[^/]+\/sim\//.test(f))).toBe(true);
  });

  it('has no violations', () => {
    expect(checkBoundaries(sources)).toEqual([]);
  });
});

describe('the boundary checker itself', () => {
  const check = (files: Record<string, string>): string[] => checkBoundaries(files).map((v) => `${v.file}:${v.rule}`);

  it('catches Three.js in pure code, even type-only', () => {
    expect(check({ 'src/game/a.ts': "import type { Vector3 } from 'three';" })).toContain('src/game/a.ts:pure-imports-three');
  });

  it('catches the wall clock, randomness and the DOM in a sim', () => {
    const found = check({
      'src/modes/x/sim/s.ts': 'export const f = () => Date.now() + Math.random() + document.body.clientWidth;',
    });
    expect(found.filter((r) => r.endsWith('pure-uses-forbidden-api'))).toHaveLength(3);
  });

  it('ignores forbidden words inside comments', () => {
    expect(check({ 'src/core/c.ts': '// never call Math.random here\n/* or window */ export const x = 1;' })).toEqual([]);
  });

  it('catches a sim importing its view, another mode, or a DOM layer', () => {
    const files = {
      'src/modes/x/sim/s.ts': "import { V } from '../view/v';\nimport { Y } from '../../y/sim/y';\nimport { U } from '../../../ui/menu';",
      'src/modes/x/view/v.ts': 'export const V = 1;',
      'src/modes/y/sim/y.ts': 'export const Y = 1;',
      'src/ui/menu.ts': 'export const U = 1;',
    };
    const found = check(files);
    expect(found).toContain('src/modes/x/sim/s.ts:pure-imports-impure');
    expect(found).toContain('src/modes/x/sim/s.ts:mode-imports-other-mode');
    expect(found.filter((r) => r === 'src/modes/x/sim/s.ts:pure-imports-impure')).toHaveLength(3);
  });

  it('allows a view to read its own sim', () => {
    expect(
      check({ 'src/modes/x/view/v.ts': "import { S } from '../sim/s';", 'src/modes/x/sim/s.ts': 'export const S = 1;' }),
    ).toEqual([]);
  });

  it('keeps core self-contained and app at the top', () => {
    const found = check({
      'src/core/c.ts': "import { G } from '../game/g';",
      'src/game/g.ts': 'export const G = 1;',
      'src/ui/u.ts': "import { A } from '../app/app';",
      'src/app/app.ts': 'export const A = 1;',
    });
    expect(found).toContain('src/core/c.ts:core-imports-outside-core');
    expect(found).toContain('src/ui/u.ts:app-is-top-level');
  });

  it('flags unknown packages', () => {
    expect(check({ 'src/ui/u.ts': "import x from 'left-pad';" })).toContain('src/ui/u.ts:unknown-package');
  });

  it('parses the import forms', () => {
    expect(importsOf("import a from 'a';\nimport type { B } from \"b\";\nexport { c } from './c';\nimport './d.css';\nconst e = import('e');")).toEqual(
      ['a', 'b', './c', './d.css', 'e'],
    );
    expect(resolveImport('src/x/y.ts', '../z', new Set(['src/z/index.ts']))).toBe('src/z/index.ts');
  });
});
