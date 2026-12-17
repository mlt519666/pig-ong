import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import '../dist/engine.js';

const E = globalThis.OngEngine;
const dir = await mkdtemp(resolve('.ong-data/stress-'));
const dbFile = resolve(dir, 'accounts.sqlite');
const liveDb = resolve(dir, 'live.sqlite');
const key = randomBytes(32).toString('hex');
const portAccount = 8861;
const portLive = 8862;
const base = 'http://127.0.0.1:' + portAccount;
const liveBase = 'http://127.0.0.1:' + portLive;
const sharedEnv = { ...process.env, ONG_ECS_LIVE_KEY: key };

function startAccountServer() {
  return spawn(process.execPath, ['server/local.mjs'], {
    env: { ...sharedEnv, ONG_PORT: String(portAccount), ONG_DB: dbFile },
    stdio: 'pipe'
  });
}

function startLiveServer() {
  return spawn(process.execPath, ['server/ecs-live.mjs'], {
    env: {
      ...sharedEnv,
      ONG_LIVE_PORT: String(portLive),
      ONG_LIVE_ORIGIN: base,
      ONG_LIVE_CONTROL: base,
      ONG_LIVE_DB: liveDb
    },
    stdio: 'pipe'
  });
}

async function waitUp(url) {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(url)).ok) return; } catch {}
    await sleep(75);
  }
  throw new Error('Server failed to start: ' + url);
}

async function api(path, body, cookie, expectedStatus = 200, origin = base) {
  const res = await fetch(origin + '/api/' + path, {
    method: body !== null && body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000)
  });
  const data = await res.json();
  if (expectedStatus !== null) assert.equal(res.status, expectedStatus, path + ' -> ' + res.status + ' ' + JSON.stringify(data));
  return { status: res.status, data, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

let accountProc = startAccountServer();
let liveProc = startLiveServer();
const sockets = [];

try {
  await Promise.all([waitUp(base + '/'), waitUp(liveBase + '/health')]);

  // 1. Concurrent Registration (20 users)
  const regStart = performance.now();
  const users = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    api('register', {
      username: 'StressPig' + String(i).padStart(2, '0'),
      password: 'StressPassword-2026',
      acceptUnbound: true
    }, '', 201)
  ));
  const regMs = Math.round(performance.now() - regStart);
  assert.equal(new Set(users.map(u => u.data.me.id)).size, 20);
  console.log(`[PASS] 1. Concurrent registration: 20 accounts in ${regMs}ms`);

  // 2. Concurrent Atomic Economy & Shape Persistence Stress (12 users x 3 parallel claims + 2 parallel upgrades)
  const econUsers = users.slice(0, 12);
  await Promise.all(econUsers.map(async (u, i) => {
    const claims = await Promise.all([
      api('feed/claim', {}, u.cookie, null),
      api('feed/claim', {}, u.cookie, null),
      api('feed/claim', {}, u.cookie, null)
    ]);
    assert.equal(claims.filter(r => r.status === 200).length, 1);
    assert.equal(claims.filter(r => r.status === 409).length, 2);

    const upgrades = await Promise.all([
      api('feed/upgrade', { stat: 'stamina' }, u.cookie, null),
      api('feed/upgrade', { stat: 'mass' }, u.cookie, null)
    ]);
    assert.equal(upgrades.filter(r => r.status === 200).length, 1);
    assert.equal(upgrades.filter(r => r.status === 409).length, 1);

    const shape = {
      ...E.DEFAULT_SHAPE,
      length: 1.05 + (i % 4) * 0.08,
      width: 0.95 + (i % 3) * 0.1,
      curl: 1.1 + (i % 5) * 0.2,
      color: i % 2 ? '#66bbdd' : '#ee77aa',
      outfit: Object.keys(E.OUTFITS)[i % Object.keys(E.OUTFITS).length],
      crown: Object.keys(E.CROWNS)[i % Object.keys(E.CROWNS).length]
    };
    const saved = (await api('shape', { shape }, u.cookie, 200)).data.shape;
    assert.equal(saved.outfit, shape.outfit);
    assert.equal(saved.crown, shape.crown);
    u.expectedShape = saved;
  }));
  console.log('[PASS] 2. Concurrent atomic economy (36 claims + 24 upgrades + 12 custom shapes): 0 race leaks');

  // 3. High-Concurrency Live WebSocket Rooms (10 simultaneous rooms = 20 live WebSocket clients)
  const rooms = await Promise.all(Array.from({ length: 10 }, async (_, idx) => {
    const host = users[idx * 2];
    const guest = users[idx * 2 + 1];
    const roomId = (await api('rooms', { mode: 'duel' }, host.cookie, 201)).data.id;
    await api('rooms/' + roomId + '/join', {}, guest.cookie, 200);
    const started = (await api('rooms/' + roomId + '/start', {}, host.cookie, 200)).data;
    const guestRoom = (await api('rooms/' + roomId, null, guest.cookie, 200)).data;
    return { id: roomId, host, guest, hostLaunch: started.launch, guestLaunch: guestRoom.launch };
  }));

  const echoRtts = [];
  const frameIntervals = [];
  let totalFrames = 0;
  let totalInputs = 0;

  const clientStreams = await Promise.all(rooms.flatMap(room => [
    { room, user: room.host, launch: room.hostLaunch, dir: 1 },
    { room, user: room.guest, launch: room.guestLaunch, dir: -1 }
  ]).map(async client => {
    const first = (await api('rooms/' + client.room.id + '/input', {
      launch: client.launch, asyncResult: true, x: client.dir, y: 0
    }, client.user.cookie, 200, liveBase)).data;
    assert.ok(first.ticket && first.streamGrant);
    const url = 'ws://127.0.0.1:' + portLive + '/api/rooms/' + client.room.id +
      '/stream?format=motion&result=async&ticket=' + encodeURIComponent(first.ticket) +
      '&grant=' + encodeURIComponent(first.streamGrant);
    const ws = new WebSocket(url, { headers: { Origin: base } });
    sockets.push(ws);
    await once(ws, 'open');
    let lastAt = 0;
    ws.addEventListener('message', event => {
      const now = performance.now();
      if (lastAt) frameIntervals.push(now - lastAt);
      lastAt = now;
      const frame = JSON.parse(event.data);
      totalFrames++;
      if (Number.isFinite(frame.echo)) echoRtts.push(Math.max(0, now - frame.echo));
    });
    return { ...client, ws };
  }));

  // Drive all 20 WebSocket clients simultaneously for 2.2 seconds (~25Hz input)
  const driveUntil = performance.now() + 2200;
  let stepIndex = 0;
  while (performance.now() < driveUntil) {
    stepIndex++;
    for (const c of clientStreams) {
      if (c.ws.readyState !== 1) continue;
      const angle = stepIndex * 0.25 * c.dir;
      c.ws.send(JSON.stringify({
        x: Number(Math.cos(angle).toFixed(3)),
        y: Number(Math.sin(angle).toFixed(3)),
        boost: stepIndex === 10,
        fart: stepIndex === 25,
        sentAt: performance.now()
      }));
      totalInputs++;
    }
    await sleep(40);
  }

  // Test mid-match disconnect & reconnect on room 0 host
  const targetClient = clientStreams[0];
  targetClient.ws.close();
  await sleep(120);
  const reAuth = (await api('rooms/' + targetClient.room.id + '/input', {
    asyncResult: true, x: 0.5, y: 0.5
  }, targetClient.user.cookie, 200, liveBase)).data;
  const reconnectWs = new WebSocket('ws://127.0.0.1:' + portLive + '/api/rooms/' + targetClient.room.id +
    '/stream?format=motion&result=async&ticket=' + encodeURIComponent(reAuth.ticket) +
    '&grant=' + encodeURIComponent(reAuth.streamGrant), { headers: { Origin: base } });
  sockets.push(reconnectWs);
  await once(reconnectWs, 'open');
  const [reconnectMsg] = await once(reconnectWs, 'message');
  assert.ok(JSON.parse(reconnectMsg.data).game?.fighters?.length >= 2);
  reconnectWs.close();

  for (const s of sockets) if (s.readyState <= 1) s.close();
  assert.ok(totalFrames > 400, 'Expected >400 broadcast frames, got ' + totalFrames);
  assert.ok(echoRtts.length > 100, 'Expected >100 echo RTT samples, got ' + echoRtts.length);
  console.log(`[PASS] 3. Concurrency WebSocket stress (10 rooms / 20 clients + reconnect): ${totalInputs} inputs, ${totalFrames} frames, echo p50=${percentile(echoRtts, 0.5).toFixed(1)}ms p95=${percentile(echoRtts, 0.95).toFixed(1)}ms, frameInterval p50=${percentile(frameIntervals, 0.5).toFixed(1)}ms p95=${percentile(frameIntervals, 0.95).toFixed(1)}ms`);

  // 4. Restart Persistence Verification (kill account server, relaunch on same SQLite, verify all data)
  accountProc.kill();
  await once(accountProc, 'exit');
  accountProc = startAccountServer();
  await waitUp(base + '/');

  const db = new DatabaseSync(dbFile);
  for (const u of econUsers) {
    const me = (await api('me', null, u.cookie, 200)).data.me;
    assert.equal(me.feed, 1);
    assert.equal(me.level, 2);
    assert.equal(me.dailyClaimed, true);
    assert.deepEqual(me.shape, u.expectedShape);
    const ledgerSum = db.prepare('SELECT sum(delta) AS s FROM feed_ledger WHERE account_id=?').get(me.id).s;
    assert.equal(2 + ledgerSum, me.feed);
  }
  db.close();
  console.log('[PASS] 4. Storage durability after full server restart: 12/12 accounts, shapes, progression & feed_ledger exact match');
} finally {
  for (const s of sockets) try { s.close(); } catch {}
  accountProc?.kill();
  liveProc?.kill();
}
