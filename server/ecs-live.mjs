import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { WebSocketServer } from 'ws';
import { ECS_LIVE_PREFIX, LiveRoom, ecsLiveSignature } from './api.mjs';
import '../dist/engine.js';

const { ONG_LIVE_ORIGIN: origin, ONG_LIVE_CONTROL: control, ONG_ECS_LIVE_KEY: key,
  ONG_LIVE_DB: filename, ONG_LIVE_PORT: port = 8770, ONG_LIVE_HOST: host = '127.0.0.1' } = process.env;
if (!origin || !control || !key || key.length < 32 || !filename) throw Error('Configure the ECS Live service.');

const roomLife = 90 * 60_000;
const doneRoomRetention = 15_000;
const checkpointInterval = 6000;
const tokenPattern = /^[a-f0-9]{64}$/;
const route = /^\/api\/rooms\/([a-f0-9]{24})\/(input|stream|leave|pause)$/;
const sha = value => createHash('sha256').update(value).digest('hex');
const fault = (status, message) => Object.assign(new Error(message), { status });
const db = new DatabaseSync(filename);
db.exec(`PRAGMA journal_mode=WAL;
  PRAGMA synchronous=NORMAL;
  PRAGMA busy_timeout=2000;
  CREATE TABLE IF NOT EXISTS live_checkpoint (id TEXT PRIMARY KEY, at INTEGER NOT NULL, room TEXT NOT NULL, pending INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS live_checkpoint_gc ON live_checkpoint(pending, at);
  CREATE TABLE IF NOT EXISTS live_leave (room_id TEXT NOT NULL, account_id TEXT NOT NULL, PRIMARY KEY(room_id,account_id));`);
const readCheckpoint = db.prepare('SELECT room FROM live_checkpoint WHERE id=?');
const writeCheckpoint = db.prepare(`INSERT INTO live_checkpoint VALUES (?,?,?,?) ON CONFLICT(id)
  DO UPDATE SET at=excluded.at,room=excluded.room,pending=excluded.pending`);
const readPendingCheckpoints = db.prepare('SELECT room FROM live_checkpoint WHERE pending=1');
const pruneCheckpoints = db.prepare('DELETE FROM live_checkpoint WHERE pending=0 AND at<?');
const insertLeave = db.prepare('INSERT OR IGNORE INTO live_leave VALUES (?,?)');
const selectLeaves = db.prepare('SELECT * FROM live_leave LIMIT 16');
const deleteLeave = db.prepare('DELETE FROM live_leave WHERE room_id=? AND account_id=?');

async function callControl(action, id, value, token = '') {
  const at = String(Date.now());
  const body = JSON.stringify(value);
  const signature = await ecsLiveSignature(key, action, id, at, token, body);
  const res = await fetch(new URL('/api/ecs-live/' + id + '/' + action, control), {
    method: 'POST', body, signal: AbortSignal.timeout(12_000), headers: {
      'Content-Type': 'application/json', 'X-Ong-Live-Proof': at + '.' + signature,
      ...(token ? { Authorization: 'Bearer ' + token } : {})
    }
  });
  if (!res.headers.get('content-type')?.includes('application/json')) throw fault(503, '账号服务暂时不可用。');
  const data = await res.json();
  if (!res.ok) throw fault(res.status, data.error);
  return data;
}

class GuangzhouRoom extends LiveRoom {
  constructor(room) {
    super({ storage: { put: () => this.save(), setAlarm() {} } }, {});
    this.room = room;
    this.room.state.clock = Date.now();
    if (!room.done) this.room.state.inputs = {};
    globalThis.OngEngine.applyMatchCoats(room.state.game, room.kind);
    this.checkpointAt = Date.now();
    this.checkpointInterval = checkpointInterval;
  }

  save() {
    const room = this.room;
    writeCheckpoint.run(room.id, Date.now(), JSON.stringify(room), Number(!room.done && !!room.state.game.result));
  }

  async sync(room, now) {
    if (room.done) return;
    if (room.state.game.result) {
      if (!this.resultAt) this.resultAt = now;
      if (!this.settling && now >= (this.retryAt || 0)) {
        this.save();
        this.settling = callControl('settle', room.id, room.state).then(({ rewards }) => {
          room.state.rewards = rewards;
          room.done = true;
          this.finishedAt = Date.now();
          this.save();
        }).catch(error => {
          this.retryAt = Date.now() + 1500;
          console.warn('Settlement pending', room.id, error.status || error.name);
        }).finally(() => { this.settling = null; });
      }
    } else if (now - this.checkpointAt >= checkpointInterval) {
      this.checkpointAt = now;
      this.save();
    }
  }
}

const rooms = new Map();
const grants = new Map();
const initial = new Map();
const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();
setInterval(() => {
  console.log('Realtime load', JSON.stringify({ rooms: rooms.size,
    sockets: [...rooms.values()].reduce((sum, room) => sum + room.sockets.size, 0),
    loopP99Ms: Math.round(loopDelay.percentile(99) / 1e6), loopMaxMs: Math.round(loopDelay.max / 1e6) }));
  loopDelay.reset();
}, 30_000).unref();
const storeRoom = room => {
  const previous = rooms.get(room.id);
  if (previous && previous.room.createdAt !== room.createdAt && (previous.room.done || !previous.sockets.size)) {
    previous.stop();
    rooms.delete(room.id);
  }
  if (!rooms.has(room.id)) rooms.set(room.id, new GuangzhouRoom(room));
  return rooms.get(room.id);
};
for (const entry of readPendingCheckpoints.iterate()) storeRoom(JSON.parse(entry.room));

let retryLeaves = false;
setInterval(async () => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (room.room.state.game.result && !room.room.done) await room.sync(room.room, now);
    const doneExpired = room.room.done && now - (room.finishedAt || room.resultAt || room.room.createdAt) > doneRoomRetention;
    if (!room.sockets.size && !room.settling && (doneExpired || now - room.room.createdAt > roomLife)) {
      room.stop();
      rooms.delete(id);
    }
  }
  for (const [id, grant] of grants) if (grant.until <= now || !rooms.has(grant.room.room.id)) grants.delete(id);
  pruneCheckpoints.run(now - roomLife * 2);
  if (retryLeaves) return;
  retryLeaves = true;
  try {
    const batch = selectLeaves.all();
    for (let i = 0; i < batch.length; i += 4) {
      await Promise.allSettled(batch.slice(i, i + 4).map(async item => {
        try {
          await callControl('leave', item.room_id, { accountId: item.account_id });
          deleteLeave.run(item.room_id, item.account_id);
        } catch { /* Keep the request until the account service acknowledges it. */ }
      }));
    }
  } finally { retryLeaves = false; }
}, 1500).unref();

function credentials(req, id) {
  const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1];
  const cookie = req.headers.cookie?.split(';').map(value => value.trim());
  const token = bearer || cookie?.find(value => value.startsWith('__Host-ong-session='))?.split('=')[1] ||
    cookie?.find(value => value.startsWith('ong_session='))?.split('=')[1];
  if (!tokenPattern.test(token || '')) throw fault(401, '请先登录。');
  const grantKey = sha(id + ':' + token);
  return { token, grantKey };
}

async function fromLaunch(id, token, launch) {
  if (!launch || !/^\d{13}$/.test(launch.at) || typeof launch.data !== 'string' ||
      !tokenPattern.test(launch.proof || '') || Math.abs(Date.now() - Number(launch.at)) > 120_000) return;
  const signature = await ecsLiveSignature(key, 'launch', id, launch.at, token, launch.data);
  if (!timingSafeEqual(Buffer.from(launch.proof, 'hex'), Buffer.from(signature, 'hex')))
    throw fault(403, '入场凭据无效。');
  return { ...JSON.parse(launch.data), expiresAt: Number(launch.at) + 120_000 };
}

async function authorize(req, id, launch) {
  const { token, grantKey } = credentials(req, id);
  if (grants.get(grantKey)?.until > Date.now() && !grants.get(grantKey).room.room.done) return grants.get(grantKey);
  if (!initial.has(grantKey)) initial.set(grantKey, (async () => {
    const data = await fromLaunch(id, token, launch) || await callControl('authorize', id, {}, token);
    const checkpoint = readCheckpoint.get(id);
    const saved = checkpoint && JSON.parse(checkpoint.room);
    const room = storeRoom(data.done || !saved || saved.createdAt !== data.createdAt ? {
      id, kind: data.kind, createdAt: data.createdAt, done: data.done, state: data.state
    } : saved);
    const grant = { room, grantKey, accountId: data.accountId,
      until: Math.min(data.expiresAt, data.createdAt + roomLife) };
    grants.set(grantKey, grant);
    return grant;
  })().finally(() => initial.delete(grantKey)));
  return initial.get(grantKey);
}

function issueTicket(grant) {
  const payload = grant.accountId + '.' + Math.min(grant.until, Date.now() + 60_000);
  const signature = createHmac('sha256', key).update('socket:' + grant.grantKey + ':' + payload).digest('hex');
  return payload + '.' + signature;
}

async function verifyTicket(req, id, ticket) {
  const { grantKey } = credentials(req, id);
  const fields = /^([a-f0-9]{24})\.(\d{13})\.([a-f0-9]{64})$/.exec(ticket || '');
  if (!fields) throw fault(401, '对战连接凭据无效。');
  const accountId = fields[1], expires = Number(fields[2]), payload = accountId + '.' + fields[2];
  if (expires <= Date.now()) throw fault(401, '对战连接凭据已过期。');
  const signature = createHmac('sha256', key).update('socket:' + grantKey + ':' + payload).digest();
  if (!timingSafeEqual(signature, Buffer.from(fields[3], 'hex'))) throw fault(401, '对战连接凭据无效。');
  const cached = grants.get(grantKey);
  if (cached && cached.accountId === accountId && cached.until > Date.now() && !cached.room.room.done) return cached;
  const loaded = rooms.get(id);
  if (loaded && !loaded.room.done && loaded.room.state.game.fighters.some(pig => pig.id === accountId && !pig.bot)) {
    const grant = { room: loaded, grantKey, accountId, until: Math.min(loaded.room.createdAt + roomLife, Math.max(expires, Date.now() + 60_000)) };
    grants.set(grantKey, grant);
    return grant;
  }
  const authorized = await authorize(req, id);
  if (authorized.accountId !== accountId) throw fault(401, '对战连接凭据无效。');
  return authorized;
}

function location(req) {
  if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.headers.origin && req.headers.origin !== origin)
    throw fault(403, '请求来源无效。');
  const url = new URL(req.url, origin);
  const match = route.exec(url.pathname);
  if (!match) throw fault(404, '找不到房间操作。');
  if (!match[1].startsWith(ECS_LIVE_PREFIX)) throw fault(421, '此房间使用原联机服务。');
  return { id: match[1], action: match[2], url };
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

const server = createServer(async (req, res) => {
  try {
    if (req.url === '/health' && req.method === 'GET') return json(res, 200, { realtime: 'guangzhou' });
    const { id, action } = location(req);
    if (action === 'stream') throw fault(426, '需要 WebSocket 连接。');
    if (req.method !== 'POST') throw fault(405, '请求方法无效。');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk.toString();
      if (raw.length > 128 * 1024) return json(res, 413, { error: '输入过长。' });
    }
    let body;
    try { body = raw ? JSON.parse(raw) : {}; }
    catch { throw fault(400, '输入格式无效。'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fault(400, '输入格式无效。');
    const { room: live, accountId, ...grant } = await authorize(req, id, body.launch);
    const room = live.room;
    const now = Date.now();
    if (action === 'pause') {
      const result = await live.pauseCup(room, body.paused === true, now);
      return json(res, result.status, await result.json());
    }
    live.update(room, accountId, body, action, now);
    await live.sync(room, now);
    if (action === 'leave') {
      insertLeave.run(id, accountId);
      live.save();
      return json(res, 200, { ok: true });
    }
    const data = live.snapshot(room, accountId, body.compact === true);
    json(res, 200, { ...data, ticket: issueTicket({ ...grant, accountId }) });
  } catch (error) {
    if (!error.status) console.warn('Realtime request', error.name);
    json(res, error.status || 503, { error: error.status ? error.message : '联机服务暂时不可用。' });
  }
});

server.on('connection', socket => socket.setNoDelay?.(true));
const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
server.on('upgrade', async (req, socket, head) => {
  socket.setNoDelay?.(true);
  try {
    const { id, action, url } = location(req);
    if (action !== 'stream') throw fault(404, '找不到房间操作。');
    const { room: live, accountId } = await verifyTicket(req, id, url.searchParams.get('ticket'));
    const room = live.room;
    if (room.done) throw fault(409, '比赛已结束。');
    const motion = url.searchParams.get('format') === 'motion';
    sockets.handleUpgrade(req, socket, head, ws => live.attach(ws, room, accountId, motion));
  } catch (error) { socket.end('HTTP/1.1 ' + (error.status || 400) + ' Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); }
});
server.listen(Number(port), host, () => console.log('Guangzhou realtime listening', port));
