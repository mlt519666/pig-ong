import { readdir, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check-only');
const testOnly = args.has('--test-only');

async function collectScripts(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'vendor' || entry.name === 'server' && dir.endsWith('dist')) continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) files.push(...await collectScripts(full));
    else if (/\.(?:js|mjs)$/.test(entry.name)) files.push(full);
  }
  return files;
}

async function runNode(scriptArgs, label) {
  const started = performance.now();
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, scriptArgs, { cwd: root, timeout: 60_000 });
    const ms = Math.round(performance.now() - started);
    console.log(`[PASS] ${label} (${ms}ms)`);
    if (stdout.trim()) console.log(stdout.trim().split('\n').map(l => '  ' + l).join('\n'));
    if (stderr.trim()) console.error(stderr.trim().split('\n').map(l => '  ' + l).join('\n'));
  } catch (error) {
    console.error(`[FAIL] ${label}`);
    if (error.stdout) console.error(error.stdout);
    if (error.stderr) console.error(error.stderr);
    throw error;
  }
}

await mkdir(resolve(root, '.ong-data'), { recursive: true });

if (!testOnly) {
  const dirs = ['dist', 'server', 'taptap', 'scripts'].map(d => resolve(root, d));
  const files = (await Promise.all(dirs.map(collectScripts))).flat();
  for (const file of files) {
    await execFileAsync(process.execPath, ['--check', file], { cwd: root });
  }
  console.log(`[PASS] Syntax check (${files.length} JS/MJS files)`);
}

if (checkOnly) process.exit(0);

const testEntries = (await readdir(resolve(root, 'server')))
  .filter(name => /^test-.*\.mjs$/.test(name))
  .sort();

for (const test of testEntries) {
  await runNode(['server/' + test], 'server/' + test);
}

if (!testOnly) {
  await runNode(['server/build.mjs'], 'build:worker');
  await runNode(['taptap/build.mjs'], 'build:taptap');
  await execFileAsync(process.execPath, ['--check', resolve(root, 'dist/server/index.js')], { cwd: root });
  await execFileAsync(process.execPath, ['--check', resolve(root, '.ong-data/taptap-build/game/config.js')], { cwd: root });
  console.log('[PASS] Built artifacts syntax check');
}
