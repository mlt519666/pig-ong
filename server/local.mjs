import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createApi, LiveRoom, verifyLiveRoomTicket } from './api.mjs';
import { createIdentityProviders } from './identity-providers.mjs';
import '../dist/engine.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.ONG_PORT || 8766);
const host = process.env.ONG_HOST || '127.0.0.1';
const databasePath = process.env.ONG_DB || resolve(root, '.ong-data', 'play.sqlite');
const publicOrigin = process.env.ONG_PUBLIC_ORIGIN;
const liveUpstream = (process.env.ONG_LIVE_UPSTREAM || '').replace(/\/+$/, '');
const liveUpstreamOrigin = liveUpstream ? new URL(liveUpstream).origin : '';
const trustProxy = Boolean(publicOrigin) || process.env.ONG_TRUST_PROXY === '1';
const pepper = process.env.ONG_PASSWORD_PEPPER || '';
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
const progressionMigration = await readFile(resolve(root, 'drizzle', '0009_cloud_progression.sql'), 'utf8');
const indexesMigration = await readFile(resolve(root, 'drizzle', '0010_concurrency_indexes.sql'), 'utf8');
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
    sqlite.exec(progressionMigration);
    sqlite.exec('PRAGMA user_version=10');
  }
  if (sqlite.prepare('PRAGMA user_version').get().user_version < 11) {
    sqlite.exec(indexesMigration);
    sqlite.exec('PRAGMA user_version=11');
  }
  sqlite.exec('COMMIT');
} catch (error) {
  sqlite.exec('ROLLBACK');
  throw error;
}

function prepare(sql) {
  const stmt = sqlite.prepare(sql);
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
const wsMod = !process.env.ONG_ECS_LIVE_KEY ? await import('ws').catch(() => null) : null;
const localTicketSecret = wsMod ? (pepper || randomBytes(32).toString('hex')) : '';
const localLiveMap = new Map();
function getLocalLiveRoom(id) {
  let live = localLiveMap.get(id);
  if (!live) {
    const store = new Map();
    live = new LiveRoom({ storage: { get: k => store.get(k), put: (k, v) => { store.set(k, v); }, setAlarm() {} } }, { DB: db });
    live.checkpointInterval = 5000;
    localLiveMap.set(id, live);
  }
  return live;
}
const localLiveRooms = wsMod ? {
  getByName: id => ({
    fetch: (input, init) => getLocalLiveRoom(id).fetch(input instanceof Request ? input : new Request(input, init))
  })
} : null;
if (wsMod) {
  setInterval(() => {
    const now = Date.now();
    for (const [id, live] of localLiveMap) {
      const doneExpired = live.room?.done && now - (live.finishedAt || live.room.createdAt) > 15_000;
      const stale = !live.room || now - live.room.createdAt > 90 * 60_000;
      if (!live.sockets.size && !live.settling && (doneExpired || stale)) {
        live.stop();
        localLiveMap.delete(id);
      }
    }
  }, 15_000).unref();
}
const gameApi = createApi(globalThis.OngEngine, {
  requirePepper: Boolean(publicOrigin),
  ...(localTicketSecret ? { ticketSecret: localTicketSecret } : {})
});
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
    if (liveUpstream && url.pathname === '/live-config.js' && ['GET', 'HEAD'].includes(req.method)) {
      const cfg = 'globalThis.ONG_CONFIG=' + JSON.stringify({ apiBase: liveUpstream, authMode: 'bearer', authClient: 'h5' }) + ';\n';
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : cfg);
      return;
    }
    const file = Object.hasOwn(staticFiles, url.pathname) && staticFiles[url.pathname];
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const wsOrigin = origin.replace(/^http/, 'ws');
    const upstreamConnect = liveUpstreamOrigin
      ? ' ' + liveUpstreamOrigin + ' ' + liveUpstreamOrigin.replace(/^http/, 'ws')
      : '';
    if (liveUpstream && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(resolve(root, 'dist', 'index.html'), 'utf8');
      const injected = html.replace('<script defer src="online.js"></script>',
        '<script defer src="/live-config.js"></script>\n  <script defer src="online.js"></script>');
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + wsOrigin + upstreamConnect + "; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
      res.end(req.method === 'HEAD' ? undefined : injected);
      return;
    }
    res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + wsOrigin + upstreamConnect + "; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    if (req.method === 'HEAD') res.end();
    else createReadStream(resolve(root, 'dist', file[0])).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    console.error('Local server request failed', error.name, error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.on('connection', socket => socket.setNoDelay?.(true));
if (wsMod) {
  const wss = new wsMod.WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  server.on('upgrade', async (req, socket, head) => {
    socket.setNoDelay?.(true);
    const reject = code => socket.end('HTTP/1.1 ' + code + ' Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    try {
      const origin = publicOrigin || 'http://' + (req.headers.host || 'localhost');
      if (req.headers.origin && req.headers.origin !== origin) return reject(403);
      const path = req.url || '/';
      if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return reject(400);
      const url = new URL(origin + path);
      const match = /^\/api\/rooms\/([a-f0-9]{24})\/stream$/.exec(url.pathname);
      if (!match) return reject(404);
      const accountId = await verifyLiveRoomTicket(localTicketSecret, match[1], url.searchParams.get('ticket'), '');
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
      wss.handleUpgrade(req, socket, head, ws => live.attach(ws, room, accountId,
        url.searchParams.get('format') === 'motion', url.searchParams.get('result') === 'async'));
    } catch {
      reject(400);
    }
  });
}
server.listen(port, host, () => console.log('猪猪 ONG！ http://' + host + ':' + port + '/'));
