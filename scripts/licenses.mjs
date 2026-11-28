// Writes the license list for the build: every runtime dependency (from
// package.json "dependencies") with its version, license name and full
// license text, into dist/licenses.txt next to the game. Run after the build;
// `--check` only verifies that every dependency has a license file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies ?? {}).sort();

const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE'];

export function collect() {
  return deps.map((name) => {
    const dir = join(root, 'node_modules', name);
    const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const file = LICENSE_NAMES.map((f) => join(dir, f)).find((f) => existsSync(f));
    return { name, version: meta.version, license: meta.license ?? 'UNKNOWN', text: file ? readFileSync(file, 'utf8').trim() : null };
  });
}

const entries = collect();
const missing = entries.filter((e) => !e.text || e.license === 'UNKNOWN');
if (missing.length > 0) {
  console.error(`licenses: missing license for ${missing.map((e) => e.name).join(', ')}`);
  process.exit(1);
}
if (process.argv.includes('--check')) {
  console.log(`licenses: ${entries.length} runtime dependencies, all with a license.`);
  process.exit(0);
}
const header = [
  'Gridwake: third-party software',
  '',
  'Everything else in the game (code, art, sound, music, text) is original.',
  'Runtime dependencies bundled into the game, with their licenses:',
  '',
];
const body = entries.map((e) => [`== ${e.name} ${e.version} (${e.license}) ==`, '', e.text, ''].join('\n'));
const out = join(root, 'dist', 'licenses.txt');
if (!existsSync(join(root, 'dist'))) {
  console.error('licenses: run the build first (dist/ is missing)');
  process.exit(1);
}
writeFileSync(out, [...header, ...body].join('\n'));
console.log(`licenses: wrote ${entries.length} entries to dist/licenses.txt`);
