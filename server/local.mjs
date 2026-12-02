import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createApi } from './api.mjs';
import '../dist/engine.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.ONG_PORT || 8766);
const host = process.env.ONG_HOST || '127.0.0.1';
const databasePath = process.env.ONG_DB || resolve(root, '.ong-data', 'play.sqlite');
if (databasePath !== ':memory:') await mkdir(dirname(databasePath), { recursive: true });
const sqlite = new DatabaseSync(databasePath);
sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
const migration = await readFile(resolve(root, 'drizzle', '0000_online.sql'), 'utf8');
const recoveryMigration = await readFile(resolve(root, 'drizzle', '0001_recovery.sql'), 'utf8');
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
const gameApi = createApi(globalThis.OngEngine);
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/guide.html': ['guide.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  ...Object.fromEntries(['fight', 'victory'].map(id =>
    ['/sounds/' + id + '.mp3', ['sounds/' + id + '.mp3', 'audio/mpeg']])),
  ...Object.fromEntries(['engine', 'view', 'audio', 'game', 'online'].map(name =>
    ['/' + name + '.js', [name + '.js', 'text/javascript; charset=utf-8']]))
};

createServer(async (req, res) => {
  try {
    const headers = new Headers(req.headers);
    headers.delete('cf-connecting-ip');
    headers.set('cf-connecting-ip', req.socket.remoteAddress || 'local');
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
    if (url.pathname.startsWith('/api/')) {
      const hasBody = !['GET', 'HEAD'].includes(req.method);
      const request = new Request(url, { method: req.method, headers,
        ...(hasBody ? { body: Readable.toWeb(req), duplex: 'half' } : {}) });
      const response = await gameApi(request, db);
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
      'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') res.end();
    else createReadStream(resolve(root, 'dist', file[0])).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    console.error('Local server request failed', error.name, error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(port, host, () => console.log('猪猪 ONG！ http://' + host + ':' + port + '/'));
