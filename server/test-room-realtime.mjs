import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const dir = await mkdtemp(resolve('.ong-data/room-realtime-'));
const dbFile = resolve(dir, 'accounts.sqlite');
const base = 'http://127.0.0.1:8854';
const child = spawn(process.execPath, ['server/local.mjs'], {
  env: { ...process.env, ONG_PORT: '8854', ONG_DB: dbFile },
  stdio: 'inherit'
});

let ws;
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

  const users = [];
  for (let i = 0; i < 3; i++) {
    users.push(await api('register', { username: 'RoomTest' + i, password: 'Fixture-password', acceptUnbound: true }, '', 201));
  }

  // Create 2v2 room: user[0]->team 0, user[1]->team 1, user[2]->team 0 (team 0 is 2/2, team 1 is 1/2)
  const roomId = (await api('rooms', { mode: '2v2' }, users[0].cookie, 201)).data.id;
  await api('rooms/' + roomId + '/join', {}, users[1].cookie, 200);
  await api('rooms/' + roomId + '/join', {}, users[2].cookie, 200);

  // Non-host cannot switch team or kick
  await api('rooms/' + roomId + '/team', { accountId: users[1].data.me.id, team: 0 }, users[1].cookie, 403);
  await api('rooms/' + roomId + '/kick', { accountId: users[2].data.me.id }, users[1].cookie, 403);

  // Moving user[1] into full team 0 (2/2) must be rejected with 409
  await api('rooms/' + roomId + '/team', { accountId: users[1].data.me.id, team: 0 }, users[0].cookie, 409);

  // Host switches user[2] from team 0 to team 1 (now team 0 has user[0], team 1 has user[1] & user[2])
  const switched = (await api('rooms/' + roomId + '/team', { accountId: users[2].data.me.id, team: 1, summary: true }, users[0].cookie, 200)).data;
  const u2 = switched.members.find(m => m.id === users[2].data.me.id);
  assert.equal(u2.team, 1);

  // Now moving user[0] into full team 1 (2/2) must also be rejected with 409
  await api('rooms/' + roomId + '/team', { accountId: users[0].data.me.id, team: 1 }, users[0].cookie, 409);

  // Host kicks user[2]
  const afterKick = (await api('rooms/' + roomId + '/kick', { accountId: users[2].data.me.id, summary: true }, users[0].cookie, 200)).data;
  assert.equal(afterKick.members.length, 2);
  assert.ok(!afterKick.members.some(m => m.id === users[2].data.me.id));

  // Host leaves waiting room via /exit (avoids Nginx ecs-live /leave route) -> host transfers to user[1]
  const left = (await api('rooms/' + roomId + '/exit', {}, users[0].cookie, 200)).data;
  assert.equal(left.dissolved, false);
  assert.equal(left.newHost, users[1].data.me.id);

  // Rejoin user[0] and start match -> test local dev WebSocket realtime stream!
  await api('rooms/' + roomId + '/join', {}, users[0].cookie, 200);
  await api('rooms/' + roomId + '/start', {}, users[1].cookie, 200);
  const first = (await api('rooms/' + roomId + '/input', { x: 0.5, y: 0, asyncResult: true }, users[1].cookie, 200)).data;
  assert.ok(first.ticket, 'local server should issue signed WS ticket when ws is installed');

  const streamUrl = 'ws://127.0.0.1:8854/api/rooms/' + roomId + '/stream?format=motion&result=async&ticket=' + encodeURIComponent(first.ticket);
  ws = new WebSocket(streamUrl);
  await once(ws, 'open');
  const sentAt = Date.now();
  ws.send(JSON.stringify({ x: 1, y: 0, sentAt }));
  let echoed = null;
  for (let i = 0; i < 15 && !echoed; i++) {
    const [msg] = await once(ws, 'message');
    const frame = JSON.parse(msg.data);
    if (frame.echo === sentAt) echoed = frame;
  }
  assert.ok(echoed?.game?.fighters?.some(p => p.id === users[1].data.me.id));
  ws.close();

  // Dissolving empty waiting room when sole host exits via /exit
  const soloRoom = (await api('rooms', { mode: 'duel' }, users[2].cookie, 201)).data.id;
  const dissolved = (await api('rooms/' + soloRoom + '/exit', {}, users[2].cookie, 200)).data;
  assert.equal(dissolved.dissolved, true);

  console.log('PASS room management (team switch/full guard/kick/host transfer/dissolve) + local dev WebSocket realtime stream & echo');
} finally {
  ws?.close();
  child.kill();
}
