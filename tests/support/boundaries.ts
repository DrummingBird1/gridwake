// Import-boundary rules for src/. Pure layers (core, physics, game and each
// mode's sim) must not reach Three.js, the DOM, the wall clock or
// Math.random, so they stay deterministic and testable in Node.

export interface Violation {
  readonly file: string;
  readonly rule: string;
  readonly detail: string;
}

const PURE = [/^src\/core\//, /^src\/physics\//, /^src\/game\//, /^src\/content\//, /^src\/modes\/[^/]+\/sim\//];

/** Where pure files may import from (besides their own mode's sim). */
const PURE_ALLOWED = [/^src\/core\//, /^src\/physics\//, /^src\/game\//, /^src\/content\//, /^src\/i18n\//, /^src\/save\/schema\.ts$/];

const ALLOWED_PACKAGES = [/^three$/, /^three\/addons\/.+/];

const FORBIDDEN_IN_PURE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bdocument\b/, 'document'],
  [/\bwindow\b/, 'window'],
  [/\bnavigator\b/, 'navigator'],
  [/\b(localStorage|sessionStorage)\b/, 'web storage'],
  [/\brequestAnimationFrame\b/, 'requestAnimationFrame'],
  [/\bperformance\s*\.\s*now\b/, 'performance.now'],
  [/\bDate\s*\.\s*now\b/, 'Date.now'],
  [/\bnew\s+Date\b/, 'new Date'],
  [/\bMath\s*\.\s*random\b/, 'Math.random'],
  [/\b(setTimeout|setInterval)\b/, 'timers'],
  [/\b(HTMLElement|AudioContext|WebGLRenderingContext)\b/, 'browser types'],
];

const IMPORT_PATTERNS = [
  /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /(?:^|[\s;])import\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

export function importsOf(source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) if (match[1]) found.push(match[1]);
  }
  return found;
}

function dirname(path: string): string {
  return path.slice(0, path.lastIndexOf('/'));
}

function normalizePath(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') out.pop();
    else if (part !== '.' && part !== '') out.push(part);
  }
  return out.join('/');
}

/** Resolve a relative specifier to a file in the source set, or the bare guess. */
export function resolveImport(from: string, specifier: string, files: ReadonlySet<string>): string {
  const base = normalizePath(`${dirname(from)}/${specifier}`);
  const withoutJs = base.replace(/\.js$/, '');
  for (const candidate of [base, `${withoutJs}.ts`, `${base}.ts`, `${base}/index.ts`]) {
    if (files.has(candidate)) return candidate;
  }
  return base;
}

const modeOf = (path: string): string | null => /^src\/modes\/([^/]+)\//.exec(path)?.[1] ?? null;
const simDirOf = (path: string): string | null => /^(src\/modes\/[^/]+\/sim\/)/.exec(path)?.[1] ?? null;

export function checkBoundaries(sources: Readonly<Record<string, string>>): Violation[] {
  const violations: Violation[] = [];
  const files = new Set(Object.keys(sources));
  for (const [file, source] of Object.entries(sources)) {
    const pure = PURE.some((p) => p.test(file));
    const isCore = file.startsWith('src/core/');
    const fileMode = modeOf(file);
    const simDir = simDirOf(file);

    for (const specifier of importsOf(source)) {
      if (!specifier.startsWith('.')) {
        if (!ALLOWED_PACKAGES.some((p) => p.test(specifier)) && !specifier.endsWith('.css')) {
          violations.push({ file, rule: 'unknown-package', detail: specifier });
        }
        if (pure && /^three(\/|$)/.test(specifier)) violations.push({ file, rule: 'pure-imports-three', detail: specifier });
        continue;
      }
      if (specifier.endsWith('.css')) continue;
      const target = resolveImport(file, specifier, files);
      if (target.startsWith('src/app/') && file !== 'src/main.ts') {
        violations.push({ file, rule: 'app-is-top-level', detail: target });
      }
      const targetMode = modeOf(target);
      if (fileMode && targetMode && fileMode !== targetMode) {
        violations.push({ file, rule: 'mode-imports-other-mode', detail: target });
      }
      if (isCore && !target.startsWith('src/core/')) {
        violations.push({ file, rule: 'core-imports-outside-core', detail: target });
      }
      if (pure) {
        const ownSim = simDir !== null && target.startsWith(simDir);
        if (!ownSim && !PURE_ALLOWED.some((p) => p.test(target))) {
          violations.push({ file, rule: 'pure-imports-impure', detail: target });
        }
      }
    }

    if (pure) {
      const code = stripComments(source);
      for (const [pattern, name] of FORBIDDEN_IN_PURE) {
        if (pattern.test(code)) violations.push({ file, rule: 'pure-uses-forbidden-api', detail: name });
      }
    }
  }
  return violations;
}
