import { readdir, mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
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

await runNode(['--test', 'taptap/reward-video.test.mjs'], 'TapTap rewarded video mock');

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
  const zipBuf = await readFile(resolve(root, '.ong-data/taptap-build/pig-ong-taptap-h5.zip'));
  const eocd = zipBuf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0, 'TapTap ZIP missing EOCD');
  const count = zipBuf.readUInt16LE(eocd + 10);
  let offset = zipBuf.readUInt32LE(eocd + 16);
  const zipNames = [];
  for (let i = 0; i < count; i++) {
    const method = zipBuf.readUInt16LE(offset + 10);
    const compSize = zipBuf.readUInt32LE(offset + 20);
    const uncompSize = zipBuf.readUInt32LE(offset + 24);
    const nameLen = zipBuf.readUInt16LE(offset + 28);
    const extraLen = zipBuf.readUInt16LE(offset + 30);
    const commentLen = zipBuf.readUInt16LE(offset + 32);
    const localOff = zipBuf.readUInt32LE(offset + 42);
    const name = zipBuf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    assert.ok(name.startsWith('game/'), 'ZIP entry must sit under game/: ' + name);
    assert.ok(!name.includes('\\'), 'ZIP entry must not contain backslash: ' + name);
    const localNameLen = zipBuf.readUInt16LE(localOff + 26);
    const localExtraLen = zipBuf.readUInt16LE(localOff + 28);
    const payload = zipBuf.subarray(localOff + 30 + localNameLen + localExtraLen, localOff + 30 + localNameLen + localExtraLen + compSize);
    const raw = method === 8 ? inflateRawSync(payload) : payload;
    assert.equal(raw.length, uncompSize, 'ZIP entry size mismatch: ' + name);
    zipNames.push(name);
    offset += 46 + nameLen + extraLen + commentLen;
  }
  for (const required of ['game/index.html', 'game/config.js', 'game/reward-video.js', 'game/privacy.html', 'game/vendor/three.module.min.js', 'game/sounds/fight.mp3', 'game/models/pig_eggy.glb', 'game/models/pig_accessories.glb']) {
    assert.ok(zipNames.includes(required), 'TapTap ZIP missing required file: ' + required);
  }
  console.log(`[PASS] Built artifacts & POSIX TapTap ZIP verified (${zipNames.length} entries, top-level=game/, 0 backslashes)`);
}
