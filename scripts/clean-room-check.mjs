#!/usr/bin/env node
// Clean-room check: only allowed file types, every asset has a recorded
// origin and license, no banned names or brands, no personal paths or email
// addresses, and no emoji in game sources.
// Usage: node scripts/clean-room-check.mjs   (exit code 1 on any problem)

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Text files we read and scan. */
const TEXT_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.json', '.md', '.html', '.css', '.txt', '.yaml', '.yml', '.svg']);
const TEXT_NAMES = new Set(['.gitignore', '.gitattributes', '.editorconfig', '.npmrc', '.nvmrc', 'LICENSE']);

/** Asset types that may exist, and the licenses each may carry. */
const ASSET_LICENSES = {
  '.woff2': ['OFL-1.1'],
  '.woff': ['OFL-1.1'],
  '.ttf': ['OFL-1.1'],
  '.otf': ['OFL-1.1'],
  '.svg': ['original', 'CC0-1.0'],
};
const ASSET_DIRS = ['public/', 'src/assets/', 'assets/'];

const TERMS_FILE = 'scripts/clean-room-terms.json';
const LOCAL_TERMS_FILE = 'clean-room.local.json';
const PROVENANCE_FILE = 'PROVENANCE.json';
const SELF = 'scripts/clean-room-check.mjs';
/** Files that legitimately name what they ban. This script is skipped for every content rule (its self-test holds samples). */
const SKIP_TERM_SCAN = new Set([TERMS_FILE, SELF, LOCAL_TERMS_FILE]);

const PERSONAL_PATTERNS = [
  ['drive path', /\b[A-Za-z]:\\{1,2}[A-Za-z]/],
  ['home path', /(?:\/home\/|\/Users\/)[A-Za-z0-9._-]+\//],
  ['email address', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/],
];
const EMAIL_ALLOWED = [/@example\.(?:com|org)$/i];
/** Marker lines written by the shared project tooling; it finds its block by them, so they stay as they are. */
const ALLOWED_LINES = [/^# --- [A-Z]:\\AI shared ignore block \(init-project\.ps1\) ---\r?$/];
const EMOJI = /\p{Extended_Pictographic}/u;

function termPattern(term, caseSensitive) {
  const words = term.trim().split(/[\s_-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![A-Za-z0-9])${words.join('[\\s_-]?')}(?![A-Za-z0-9])`, caseSensitive ? 'u' : 'iu');
}

function loadTerms(text) {
  const parsed = JSON.parse(text);
  return [
    ...(parsed.caseSensitive ?? []).map((t) => ({ term: t, re: termPattern(t, true) })),
    ...(parsed.caseInsensitive ?? []).map((t) => ({ term: t, re: termPattern(t, false) })),
  ];
}

function listFiles() {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return out
    .split('\0')
    .filter(Boolean)
    .filter((f) => existsSync(join(ROOT, f)));
}

function isAssetPath(file) {
  return ASSET_DIRS.some((dir) => file.startsWith(dir)) || extname(file) in ASSET_LICENSES;
}

/** Pure rule engine, so it can be self-tested on synthetic files. */
export function checkFiles(files, read, terms, provenance) {
  const problems = [];
  const listed = new Map((provenance.assets ?? []).map((a) => [a.path, a]));

  for (const file of files) {
    const ext = extname(file).toLowerCase();
    const base = file.split('/').pop() ?? file;
    const isText = TEXT_EXTENSIONS.has(ext) || TEXT_NAMES.has(base);

    if (isAssetPath(file)) {
      const allowed = ASSET_LICENSES[ext];
      if (!allowed) {
        problems.push(`${file}: asset type ${ext || '(none)'} is not allowed (code-generated art and sound only)`);
      } else {
        const entry = listed.get(file);
        if (!entry) problems.push(`${file}: asset missing from ${PROVENANCE_FILE}`);
        else {
          if (!allowed.includes(entry.license)) problems.push(`${file}: license ${entry.license} not allowed for ${ext}`);
          if (!entry.source) problems.push(`${file}: provenance entry has no source`);
        }
      }
    } else if (!isText) {
      problems.push(`${file}: file type ${ext || '(none)'} is not allowed`);
    }

    if (!isText || file === SELF) continue;
    const text = read(file);

    if (!SKIP_TERM_SCAN.has(file)) {
      for (const { term, re } of terms) {
        const match = re.exec(text);
        if (match) problems.push(`${file}: banned name "${term}" (found "${match[0]}")`);
      }
    }
    const scanned = text
      .split('\n')
      .filter((line) => !ALLOWED_LINES.some((ok) => ok.test(line)))
      .join('\n');
    for (const [label, re] of PERSONAL_PATTERNS) {
      const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
      for (const match of scanned.matchAll(global)) {
        if (label === 'email address' && EMAIL_ALLOWED.some((ok) => ok.test(match[0]))) continue;
        problems.push(`${file}: ${label} "${match[0]}"`);
        break;
      }
    }
    if (file.startsWith('src/') && EMOJI.test(text)) {
      const match = EMOJI.exec(text);
      problems.push(`${file}: emoji "${match?.[0]}" in game source (use drawn or text icons)`);
    }
  }

  for (const path of listed.keys()) {
    if (!files.includes(path)) problems.push(`${PROVENANCE_FILE}: lists ${path}, which does not exist`);
  }
  return problems;
}

function selfTest(terms) {
  const files = {
    'src/a.ts': 'const city = "Grand-Theft city"; // WASTED',
    'src/b.ts': 'const x = "gta";',
    'docs/c.md': 'See C:\\Users\\someone\\x and me@mail.net',
    'public/logo.png': '',
    'public/font.woff2': '',
    'src/d.ts': 'const icon = "\u{1F3C1}";',
  };
  const problems = checkFiles(Object.keys(files), (f) => files[f], terms, {
    assets: [{ path: 'public/font.woff2', license: 'MIT', source: 'x' }],
  });
  const expect = (fragment) => {
    if (!problems.some((p) => p.includes(fragment))) throw new Error(`self-test: expected a problem containing "${fragment}"`);
  };
  expect('src/a.ts: banned name "grand theft"');
  expect('src/a.ts: banned name "WASTED"');
  expect('drive path');
  expect('email address');
  expect('public/logo.png: asset type .png');
  expect('license MIT not allowed');
  expect('src/d.ts: emoji');
  if (problems.some((p) => p.startsWith('src/b.ts'))) throw new Error('self-test: lower-case "gta" must not match a case-sensitive term');
}

function main() {
  const terms = loadTerms(readFileSync(join(ROOT, TERMS_FILE), 'utf8'));
  selfTest(terms);
  const localPath = join(ROOT, LOCAL_TERMS_FILE);
  const allTerms = existsSync(localPath) ? [...terms, ...loadTerms(readFileSync(localPath, 'utf8'))] : terms;
  const provenance = JSON.parse(readFileSync(join(ROOT, PROVENANCE_FILE), 'utf8'));
  const files = listFiles();
  const problems = checkFiles(files, (f) => readFileSync(join(ROOT, f), 'utf8'), allTerms, provenance);
  const where = relative(process.cwd(), ROOT) || '.';
  if (problems.length > 0) {
    console.error(`clean-room: ${problems.length} problem(s) in ${where}`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  const localNote = existsSync(localPath) ? `, plus ${LOCAL_TERMS_FILE}` : '';
  console.log(`clean-room: ${files.length} files checked against ${allTerms.length} banned terms${localNote}. No problems.`);
}

main();
