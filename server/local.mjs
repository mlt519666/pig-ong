import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { LiveRoom, createApi, verifyLiveRoomTicket } from './api.mjs';
import { createIdentityProviders } from './identity-providers.mjs';
import '../dist/engine.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = process.env.ONG_PORT !== undefined && process.env.ONG_PORT !== '' ? Number(process.env.ONG_PORT) : 8766;
const host = process.env.ONG_HOST || '127.0.0.1';
const databasePath = process.env.ONG_DB || resolve(root, '.ong-data', 'play.sqlite');
const publicOrigin = process.env.ONG_PUBLIC_ORIGIN;
const trustProxy = Boolean(publicOrigin) || process.env.ONG_TRUST_PROXY === '1';
const pepper = process.env.ONG_PASSWORD_PEPPER || '';
const localTicketSecret = pepper || randomBytes(32).toString('hex');
const legacyPeppers = { ecs: process.env.ONG_LEGACY_ECS_PEPPER };
const identities = createIdentityProviders(process.env);
if (publicOrigin) {
  const url = new URL(publicOrigin);
  if (url.protocol !== 'https:' || url.origin !== publicOrigin || pepper.length < 32) {
    throw new Error('Set ONG_PUBLIC_ORIGIN to the exact HTTPS origin and ONG_PASSWORD_PEPPER to a stable secret of at least 32 characters.');
  }
}
if (databasePath !== ':memory:') await mkdir(dirname(databasePath), { recursive: true });
const sqlite = new DatabaseSync(databasePath);
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
const migration = await readFile(resolve(root, 'drizzle', '0000_online.sql'), 'utf8');
const recoveryMigration = await readFile(resolve(root, 'drizzle', '0001_recovery.sql'), 'utf8');
const importsMigration = await readFile(resolve(root, 'drizzle', '0002_account_imports.sql'), 'utf8');
const idsMigration = await readFile(resolve(root, 'drizzle', '0003_legacy_account_ids.sql'), 'utf8');
const identityMigration = await readFile(resolve(root, 'drizzle', '0004_identity.sql'), 'utf8');
const matchmakingMigration = await readFile(resolve(root, 'drizzle', '0005_matchmaking.sql'), 'utf8');
const levelMigration = await readFile(resolve(root, 'drizzle', '0006_pig_level.sql'), 'utf8');
const tutorialMigration = await readFile(resolve(root, 'drizzle', '0007_tutorial_gifts.sql'), 'utf8');
const rematchMigration = await readFile(resolve(root, 'drizzle', '0008_room_rematch.sql'), 'utf8');
const concurrencyMigration = await readFile(resolve(root, 'drizzle', '0009_concurrency_indexes.sql'), 'utf8');
sqlite.exec('BEGIN IMMEDIATE');
try {
  if (!sqlite.prepare('PRAGMA user_version').get().user_version) {
    sqlite.exec(migration);
    sqlite.exec('PRAGMA user_version=1');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 2) {
    sqlite.exec(recoveryMigration);
    sqlite.exec('PRAGMA user_version=2');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 3) {
    sqlite.exec(importsMigration);
    sqlite.exec('PRAGMA user_version=3');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 4) {
    sqlite.exec(idsMigration);
    sqlite.exec('PRAGMA user_version=4');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 5) {
    sqlite.exec(identityMigration);
    sqlite.exec('PRAGMA user_version=5');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 6) {
    sqlite.exec(matchmakingMigration);
    sqlite.exec('PRAGMA user_version=6');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 7) {
    sqlite.exec(levelMigration);
    sqlite.exec('PRAGMA user_version=7');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 8) {
    sqlite.exec(tutorialMigration);
    sqlite.exec('PRAGMA user_version=8');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 9) {
    sqlite.exec(rematchMigration);
    sqlite.exec('PRAGMA user_version=9');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 10) {
    sqlite.exec(concurrencyMigration);
    sqlite.exec('PRAGMA user_version=10');
  }
  sqlite.exec('COMMIT');
} catch (error) {
  sqlite.exec('ROLLBACK');
  throw error;
}

const stmtCache = new Map();
function prepare(sql) {
  let stmt = stmtCache.get(sql);
  if (!stmt) {
    stmt = sqlite.prepare(sql);
    if (stmtCache.size > 256) stmtCache.clear();
    stmtCache.set(sql, stmt);
  }
  return { bind: (...values) => ({
    first: () => stmt.get(...values) ?? null,
    all: () => ({ results: stmt.all(...values) }),
    run: () => ({ meta: { changes: Number(stmt.run(...values).changes) } })
  }) };
}
const db = {
  prepare,
  batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(statement => statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  }
};

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 4096;
const EMPTY_BUF = Buffer.alloc(0);

function encodeWsFrame(opcode, payload = EMPTY_BUF) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return len ? Buffer.concat([header, buf]) : header;
}

class LocalWebSocket {
  constructor(socket, head = EMPTY_BUF) {
    this.socket = socket;
    this.readyState = 1;
    this._buf = EMPTY_BUF;
    this._frag = [];
    this._fragBytes = 0;
    this._listeners = new Map();
    this._closed = false;
    socket.on('data', chunk => this._onData(chunk));
    socket.on('close', () => this._finish(1006, ''));
    socket.on('error', err => {
      this._emit('error', err);
      this._finish(1006, '');
    });
    if (head?.length) this._onData(head);
  }

  get bufferedAmount() {
    return this.socket.writableLength || 0;
  }

  addEventListener(type, fn) {
    let set = this._listeners.get(type);
    if (!set) { set = new Set(); this._listeners.set(type, set); }
    set.add(fn);
  }

  on(type, fn) {
    this.addEventListener(type, fn);
  }

  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  _emit(type, event) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(event); } catch {}
    }
  }

  _finish(code, reason) {
    if (this._closed) return;
    this._closed = true;
    this.readyState = 3;
    this._buf = EMPTY_BUF;
    this._frag = [];
    this._fragBytes = 0;
    this._emit('close', { code, reason });
  }

  send(data) {
    if (this.readyState !== 1 || this.socket.destroyed || !this.socket.writable) {
      throw new Error('WebSocket is not open');
    }
    this.socket.write(encodeWsFrame(0x1, Buffer.from(String(data), 'utf8')));
  }

  ping(data = EMPTY_BUF) {
    if (this.readyState !== 1 || this.socket.destroyed) return;
    this.socket.write(encodeWsFrame(0x9, data));
  }

  close(code = 1000, reason = '') {
    if (this._closed) return;
    const wasOpen = this.readyState === 1;
    this.readyState = 2;
    if (wasOpen && !this.socket.destroyed && this.socket.writable) {
      const reasonBuf = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123);
      const body = Buffer.allocUnsafe(2 + reasonBuf.length);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      try { this.socket.end(encodeWsFrame(0x8, body)); } catch { this.socket.destroy(); }
    } else if (!this.socket.destroyed) {
      this.socket.destroy();
    }
    this._finish(code, reason);
  }

  _onData(chunk) {
    if (this._closed) return;
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    while (this._buf.length >= 2) {
      const b0 = this._buf[0], b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this._buf.length < 4) break;
        len = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this._buf.length < 10) break;
        len = Number(this._buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (len > MAX_WS_PAYLOAD) {
        this.close(1009, 'payload too large');
        return;
      }
      const need = offset + (masked ? 4 : 0) + len;
      if (this._buf.length < need) break;
      const payload = Buffer.allocUnsafe(len);
      if (masked) {
        const maskOffset = offset;
        const dataOffset = offset + 4;
        for (let i = 0; i < len; i++) {
          payload[i] = this._buf[dataOffset + i] ^ this._buf[maskOffset + (i & 3)];
        }
      } else {
        this._buf.copy(payload, 0, offset, need);
      }
      this._buf = need === this._buf.length ? EMPTY_BUF : this._buf.subarray(need);
      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        this.close(code, reason);
        return;
      }
      if (opcode === 0x9) {
        if (!this.socket.destroyed && this.socket.writable) {
          try { this.socket.write(encodeWsFrame(0xA, payload)); } catch {}
        }
        continue;
      }
      if (opcode === 0xA) {
        this._emit('pong', payload);
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        this._fragBytes += payload.length;
        if (this._fragBytes > MAX_WS_PAYLOAD) {
          this.close(1009, 'payload too large');
          return;
        }
        this._frag.push(payload);
        if (fin) {
          const full = this._frag.length === 1 ? this._frag[0] : Buffer.concat(this._frag);
          this._frag = [];
          this._fragBytes = 0;
          this._emit('message', { data: full.toString('utf8') });
        }
      }
    }
  }
}

const localLiveMap = new Map();
function getLocalLiveRoom(id) {
  let live = localLiveMap.get(id);
  if (!live) {
    const store = new Map();
    live = new LiveRoom({
      storage: {
        get: async k => store.get(k),
        put: async (k, v) => { store.set(k, v); },
        deleteAll: async () => { store.clear(); },
        setAlarm: async () => {}
      }
    }, { DB: db });
    live.checkpointInterval = 6000;
    localLiveMap.set(id, live);
  }
  return live;
}
const localLiveRooms = {
  getByName(id) {
    const live = getLocalLiveRoom(id);
    return { fetch: (url, init) => live.fetch(new Request(url, init)) };
  },
  evict(id) {
    const live = localLiveMap.get(id);
    if (live) { live.stop(); localLiveMap.delete(id); }
  }
};
setInterval(() => {
  const now = Date.now();
  for (const [id, live] of localLiveMap) {
    if (!live.room) continue;
    const doneExpired = live.room.done && now - (live.finishedAt || live.resultAt || live.room.createdAt) > 15_000;
    if (!live.sockets.size && !live.settling && (doneExpired || now - live.room.createdAt > 90 * 60_000)) {
      live.stop();
      localLiveMap.delete(id);
    }
  }
}, 15_000).unref();

const gameApi = createApi(globalThis.OngEngine, { requirePepper: Boolean(publicOrigin), ticketSecret: localTicketSecret });
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/guide.html': ['guide.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/models/pig_eggy.glb': ['models/pig_eggy.glb', 'model/gltf-binary'],
  '/models/pig_accessories.glb': ['models/pig_accessories.glb', 'model/gltf-binary'],
  ...Object.fromEntries(['fight', 'victory'].map(id =>
    ['/sounds/' + id + '.mp3', ['sounds/' + id + '.mp3', 'audio/mpeg']])),
  ...Object.fromEntries(['engine', 'view', 'arena3d', 'audio', 'game', 'online', 'tutorial', 'vendor/three.module.min'].map(name =>
    ['/' + name + '.js', [name + '.js', 'text/javascript; charset=utf-8']]))
};

const server = createServer(async (req, res) => {
  try {
    const headers = new Headers(req.headers);
    headers.delete('cf-connecting-ip');
    const proxyIp = req.headers['x-real-ip'];
    headers.set('cf-connecting-ip', trustProxy && typeof proxyIp === 'string' && isIP(proxyIp)
      ? proxyIp : req.socket.remoteAddress || 'local');
    const origin = publicOrigin || 'http://' + (req.headers.host || 'localhost');
    const path = req.url || '/';
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) {
      res.writeHead(400).end();
      return;
    }
    const url = new URL(origin + path);
    if (url.pathname.startsWith('/api/')) {
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const request = new Request(url, { method: req.method, headers,
        ...(hasBody ? { body: Readable.toWeb(req), duplex: 'half' } : {}) });
      const response = await gameApi(request, db, pepper, legacyPeppers, '', identities, localLiveRooms, process.env.ONG_ECS_LIVE_KEY);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(res);
      else res.end();
      return;
    }
    const file = Object.hasOwn(staticFiles, url.pathname) && staticFiles[url.pathname];
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const wsOrigin = origin.replace(/^http/, 'ws');
    res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + wsOrigin + "; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    if (req.method === 'HEAD') res.end();
    else createReadStream(resolve(root, 'dist', file[0])).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    console.error('Local server request failed', error.name, error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.on('connection', socket => socket.setNoDelay?.(true));
server.on('upgrade', async (req, socket, head) => {
  socket.setNoDelay?.(true);
  const reject = status => socket.end('HTTP/1.1 ' + status + ' Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  try {
    const origin = publicOrigin || 'http://' + (req.headers.host || 'localhost');
    if (req.headers.origin && req.headers.origin !== origin) return reject(403);
    const path = req.url || '/';
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return reject(400);
    const url = new URL(origin + path);
    const match = /^\/api\/rooms\/([a-f0-9]{24})\/stream$/.exec(url.pathname);
    if (!match) return reject(404);
    const wsKey = req.headers['sec-websocket-key'];
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof wsKey !== 'string') return reject(426);
    const cookies = (req.headers.cookie || '').split(';').map(part => part.trim());
    const findCookie = name => cookies.find(part => part.startsWith(name + '='))?.slice(name.length + 1);
    const bearer = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')?.[1];
    const cookie = bearer || findCookie('__Host-ong-session') || findCookie('ong_session') || '';
    const accountId = await verifyLiveRoomTicket(localTicketSecret, match[1], url.searchParams.get('ticket'),
      publicOrigin ? cookie : '');
    if (!accountId) return reject(401);
    const live = getLocalLiveRoom(match[1]);
    if (!live.room) {
      live.loading ||= live.load(match[1], accountId).finally(() => { live.loading = null; });
      await live.loading;
    }
    const room = live.room;
    if (!room) return reject(404);
    if (room.done) return reject(409);
    if (!room.state.game.fighters.some(pig => pig.id === accountId && !pig.bot)) return reject(403);
    const accept = createHash('sha1').update(wsKey + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
    );
    const ws = new LocalWebSocket(socket, head);
    live.attach(ws, room, accountId, url.searchParams.get('format') === 'motion');
  } catch {
    reject(400);
  }
});

server.listen(port, host, () => console.log('猪猪 ONG！ http://' + host + ':' + server.address().port + '/'));
