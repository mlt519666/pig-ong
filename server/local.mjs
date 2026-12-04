import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.mjs';
import { createIdentityProviders } from './identity-providers.mjs';
import '../dist/engine.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.ONG_PORT || 8766);
const host = process.env.ONG_HOST || '127.0.0.1';
const databasePath = process.env.ONG_DB || resolve(root, '.ong-data', 'play.sqlite');
const publicOrigin = process.env.ONG_PUBLIC_ORIGIN;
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
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
const migration = await readFile(resolve(root, 'drizzle', '0000_online.sql'), 'utf8');
const recoveryMigration = await readFile(resolve(root, 'drizzle', '0001_recovery.sql'), 'utf8');
const importsMigration = await readFile(resolve(root, 'drizzle', '0002_account_imports.sql'), 'utf8');
const idsMigration = await readFile(resolve(root, 'drizzle', '0003_legacy_account_ids.sql'), 'utf8');
const identityMigration = await readFile(resolve(root, 'drizzle', '0004_identity.sql'), 'utf8');
const matchmakingMigration = await readFile(resolve(root, 'drizzle', '0005_matchmaking.sql'), 'utf8');
const levelMigration = await readFile(resolve(root, 'drizzle', '0006_pig_level.sql'), 'utf8');
const tutorialMigration = await readFile(resolve(root, 'drizzle', '0007_tutorial_gifts.sql'), 'utf8');
const rematchMigration = await readFile(resolve(root, 'drizzle', '0008_room_rematch.sql'), 'utf8');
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
const gameApi = createApi(globalThis.OngEngine, { requirePepper: Boolean(publicOrigin) });
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/guide.html': ['guide.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  ...Object.fromEntries(['fight', 'victory'].map(id =>
    ['/sounds/' + id + '.mp3', ['sounds/' + id + '.mp3', 'audio/mpeg']])),
  ...Object.fromEntries(['engine', 'view', 'arena3d', 'audio', 'game', 'online', 'tutorial', 'vendor/three.module.min'].map(name =>
    ['/' + name + '.js', [name + '.js', 'text/javascript; charset=utf-8']]))
};

createServer(async (req, res) => {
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
      const response = await gameApi(request, db, pepper, legacyPeppers, '', identities, null, process.env.ONG_ECS_LIVE_KEY);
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
    res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    if (req.method === 'HEAD') res.end();
    else createReadStream(resolve(root, 'dist', file[0])).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    console.error('Local server request failed', error.name, error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, host, () => console.log('猪猪 ONG！ http://' + host + ':' + port + '/'));
