// EMPI Studio Engine build: Rust → wasm32, TypeScript → browser JS (Node's own type stripping, so
// no npm dependency), into static/studio-app/engine/.
//   node engine/build.mjs [--test]   (--test also runs the Rust and the wasm tests)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'static', 'studio-app', 'engine');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: here, stdio: 'inherit' });

if (process.argv.includes('--test')) run('cargo', ['test', '--offline', '--quiet']);
if (!process.argv.includes('--js-only')) run('cargo', ['build', '--offline', '--release', '--quiet', '--target', 'wasm32-unknown-unknown']);
mkdirSync(out, { recursive: true });
if (!process.argv.includes('--js-only')) copyFileSync(join(here, 'target', 'wasm32-unknown-unknown', 'release', 'empi_studio_engine.wasm'), join(out, 'empi_studio_engine.wasm'));

const strip = (f) => stripTypeScriptTypes(readFileSync(join(here, 'ts', f), 'utf8'), { mode: 'strip' });
const unmodule = (s) => s.replace(/ +$/gm, '').replace(/^export /gm, '').replace(/^import .*$/gm, '');
const header = '// EMPI Studio Engine (AGPL-3.0-or-later). Built from engine/ts by engine/build.mjs; edit the .ts sources.\n';
// The worklet is one classic module: the core, then the processor.
writeFileSync(join(out, 'worklet.js'), header + unmodule(strip('core.ts')) + '\n' + unmodule(strip('pages.ts')) + '\n' + unmodule(strip('worklet.ts')));
writeFileSync(join(out, 'engine.js'), header + strip('engine.ts').replace(/^import type .*$/gm, '').replace("from './mixspec.ts'", "from './mixspec.js'"));
writeFileSync(join(out, 'mixspec.js'), header + strip('mixspec.ts').replace(/ +$/gm, ''));
const esm = (f) => header + strip(f).replace(/^import type .*$/gm, '').replace(/from '\.\/(\w+)\.ts'/g, "from './$1.js'");
writeFileSync(join(out, 'offline.js'), esm('offline.ts'));
writeFileSync(join(out, 'plugins.js'), esm('plugins.ts'));
writeFileSync(join(out, 'link.js'), esm('link.ts'));
writeFileSync(join(out, 'core.js'), header + strip('core.ts').replace(/ +$/gm, ''));
writeFileSync(join(out, 'supercollider.js'), header + strip('supercollider.ts').replace(/^import type .*$/gm, ''));
console.log(`built → ${out}`);

if (process.argv.includes('--test')) run('node', ['--test', join(here, 'test', 'wasm.test.mjs'), join(here, 'test', 'pages.test.mjs')]);
