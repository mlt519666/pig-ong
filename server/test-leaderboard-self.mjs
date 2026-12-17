import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const dir = await mkdtemp(resolve('.ong-data/leaderboard-self-'));
const dbFile = resolve(dir, 'accounts.sqlite');
const base = 'http://127.0.0.1:8855';
const child = spawn(process.execPath, ['server/local.mjs'], {
  env: { ...process.env, ONG_PORT: '8855', ONG_DB: dbFile },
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

  const alpha = await api('register', { username: 'AlphaPig', password: 'Fixture-password', acceptUnbound: true }, '', 201);
  const beta = await api('register', { username: 'BetaPig', password: 'Fixture-password', acceptUnbound: true }, '', 201);
  const gamma = await api('register', { username: 'GammaPig', password: 'Fixture-password', acceptUnbound: true }, '', 201);

  // Unranked initially
  const empty = (await api('leaderboard?page=1&mode=all', null, gamma.cookie)).data;
  assert.deepEqual(empty.self, { rank: null, name: 'GammaPig', rings: 0 });

  // Seed settled cup & friends rooms + excluded practice room
  db = new DatabaseSync(dbFile);
  const now = Date.now();
  db.prepare("INSERT INTO rooms(id,host,mode,status,created_at,kind) VALUES (?,?,?,?,?,?)").run('1'.repeat(24), alpha.data.me.id, 'duel', 'done', now, 'cup');
  db.prepare("INSERT INTO rooms(id,host,mode,status,created_at,kind) VALUES (?,?,?,?,?,?)").run('2'.repeat(24), beta.data.me.id, '2v2', 'done', now, 'friends');
  db.prepare("INSERT INTO rooms(id,host,mode,status,created_at,kind) VALUES (?,?,?,?,?,?)").run('3'.repeat(24), gamma.data.me.id, 'duel', 'done', now, 'practice');

  // Alpha: 5 (duel), Beta: 5 (2v2), Gamma: 2 (duel) + 99 (practice, must be excluded)
  db.prepare('INSERT INTO payouts(room_id,account_id,feed,rings) VALUES (?,?,?,?)').run('1'.repeat(24), alpha.data.me.id, 2, 5);
  db.prepare('INSERT INTO payouts(room_id,account_id,feed,rings) VALUES (?,?,?,?)').run('2'.repeat(24), beta.data.me.id, 2, 5);
  db.prepare('INSERT INTO payouts(room_id,account_id,feed,rings) VALUES (?,?,?,?)').run('1'.repeat(24), gamma.data.me.id, 0, 2);
  db.prepare('INSERT INTO payouts(room_id,account_id,feed,rings) VALUES (?,?,?,?)').run('3'.repeat(24), gamma.data.me.id, 0, 99);

  // Overall: Alpha #1 (5, handle alphapig), Beta #2 (5, handle betapig), Gamma #3 (2)
  assert.deepEqual((await api('leaderboard?page=1&mode=all', null, alpha.cookie)).data.self, { rank: 1, name: 'AlphaPig', rings: 5 });
  assert.deepEqual((await api('leaderboard?page=1&mode=all', null, beta.cookie)).data.self, { rank: 2, name: 'BetaPig', rings: 5 });
  assert.deepEqual((await api('leaderboard?page=1&mode=all', null, gamma.cookie)).data.self, { rank: 3, name: 'GammaPig', rings: 2 });

  // Mode-specific: in duel, Alpha #1 (5), Gamma #2 (2), Beta unranked
  assert.deepEqual((await api('leaderboard?page=1&mode=duel', null, gamma.cookie)).data.self, { rank: 2, name: 'GammaPig', rings: 2 });
  assert.deepEqual((await api('leaderboard?page=1&mode=duel', null, beta.cookie)).data.self, { rank: null, name: 'BetaPig', rings: 0 });
  assert.deepEqual((await api('leaderboard?page=1&mode=2v2', null, beta.cookie)).data.self, { rank: 1, name: 'BetaPig', rings: 5 });

  console.log('PASS leaderboard self rank: unranked, tie-break by handle, practice excluded, mode filters');
} finally {
  db?.close();
  child.kill();
}
