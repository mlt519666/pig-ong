import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const dir = await mkdtemp(resolve('.ong-data/cloud-economy-'));
const dbFile = resolve(dir, 'accounts.sqlite');
const base = 'http://127.0.0.1:8853';
const child = spawn(process.execPath, ['server/local.mjs'], {
  env: { ...process.env, ONG_PORT: '8853', ONG_DB: dbFile },
  stdio: 'inherit'
});

let db;
async function api(path, body, cookie, expectedStatus = 200) {
  const res = await fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000)
  });
  const data = await res.json();
  if (expectedStatus !== null) assert.equal(res.status, expectedStatus, path + ' -> ' + JSON.stringify(data));
  return { status: res.status, data, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base)).ok) break; } catch {}
    if (i === 59) throw new Error('local server did not start');
    await sleep(100);
  }
  const reg = await api('register', { username: 'EconPig', password: 'Fixture-password', acceptUnbound: true }, '', 201);
  const cookie = reg.cookie;
  assert.equal(reg.data.me.feed, 2);
  assert.equal(reg.data.me.stamina, 1);
  assert.equal(reg.data.me.mass, 1);
  assert.equal(reg.data.me.level, 1);
  assert.equal(reg.data.me.dailyClaimed, false);

  // Forging level directly must NOT escalate DB level (returns authoritative level for old-client compatibility)
  const forgeAttempt = await api('profile/level', { level: 8 }, cookie, 200);
  assert.equal(forgeAttempt.data.level, 1);
  assert.equal(forgeAttempt.data.serverManaged, true);
  assert.equal((await api('me', null, cookie, 200)).data.me.level, 1);

  // Concurrent daily claims must succeed exactly once
  const claims = await Promise.all([
    api('feed/claim', {}, cookie, null),
    api('feed/claim', {}, cookie, null),
    api('feed/claim', {}, cookie, null)
  ]);
  assert.equal(claims.filter(r => r.status === 200).length, 1);
  assert.equal(claims.filter(r => r.status === 409).length, 2);
  const afterClaim = claims.find(r => r.status === 200).data.me;
  assert.equal(afterClaim.feed, 4);
  assert.equal(afterClaim.dailyClaimed, true);

  // Concurrent upgrades with 4 feed (cost 3) must succeed exactly once
  const upgrades = await Promise.all([
    api('feed/upgrade', { stat: 'stamina' }, cookie, null),
    api('feed/upgrade', { stat: 'mass' }, cookie, null)
  ]);
  assert.equal(upgrades.filter(r => r.status === 200).length, 1);
  assert.equal(upgrades.filter(r => r.status === 409).length, 1);
  const afterUpgrade = upgrades.find(r => r.status === 200).data.me;
  assert.equal(afterUpgrade.feed, 1);
  assert.equal(afterUpgrade.level, 2);
  assert.equal(afterUpgrade.stamina + afterUpgrade.mass, 3);

  // Restore while already full must be rejected
  await api('feed/restore', {}, cookie, 409);

  // Simulate wear (e.g. from cup rounds) and verify atomic restore
  db = new DatabaseSync(dbFile);
  db.prepare('UPDATE accounts SET wear_cents=120, balance=80 WHERE id=?').run(afterUpgrade.id);
  const restored = (await api('feed/restore', {}, cookie, 200)).data.me;
  assert.equal(restored.feed, 0);
  assert.equal(restored.balance, 100);
  assert.equal(restored.wearCents, 0);

  // Fresh login must preserve exact cloud progression
  await api('logout', {}, cookie, 200);
  const relogin = await api('login', { username: 'EconPig', password: 'Fixture-password' }, '', 200);
  assert.equal(relogin.data.me.feed, 0);
  assert.equal(relogin.data.me.level, 2);
  assert.equal(relogin.data.me.dailyClaimed, true);
  assert.equal(relogin.data.me.balance, 100);
  assert.equal(relogin.data.me.wearCents, 0);

  // Verify ledger records match exact operations (+2, -3, -1)
  const ledger = db.prepare('SELECT delta, reason FROM feed_ledger WHERE account_id=? ORDER BY created_at, id').all(afterUpgrade.id);
  assert.equal(ledger.length, 3);
  assert.equal(ledger.reduce((sum, row) => sum + row.delta, 0), -2);
  console.log('PASS cloud progression: anti-forge level, atomic daily claim, concurrent upgrade guard, restore, fresh login persistence & ledger');
} finally {
  db?.close();
  child.kill();
}
