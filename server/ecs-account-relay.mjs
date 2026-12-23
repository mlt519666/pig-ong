import { createServer } from 'node:http';
import { connect } from 'node:http2';
import { readFileSync } from 'node:fs';
import { resolve4 } from 'node:dns/promises';

const upstream = 'https://pig-ong-ip-relay.pages.dev';
const token = /X-Ong-Bridge-Token "([a-f0-9]{64})"/.exec(
  readFileSync(process.env.ONG_RELAY_CONFIG, 'utf8'))?.[1];
if (!token) throw Error('Configure the account relay credential.');
let session;
let pendingConnection, addresses = [], resolvedAt = 0, nextAddress = 0;
const responseAt = new WeakMap();
const blocked = new Set(['host', 'connection', 'upgrade', 'keep-alive', 'proxy-connection', 'transfer-encoding',
  'http2-settings', 'te', 'x-ong-bridge-token']);

async function connection() {
  if (session && !session.closed && !session.destroyed && !session.connecting) return session;
  if (!pendingConnection) pendingConnection = (async () => {
    if (!addresses.length || Date.now() - resolvedAt > 60_000) {
      addresses = await resolve4(new URL(upstream).hostname);
      resolvedAt = Date.now();
    }
    const candidates = [];
    const attempts = Array.from({ length: Math.min(2, addresses.length) }, () => {
      const address = addresses[nextAddress++ % addresses.length];
      const current = connect(upstream, { family: 4,
        lookup: (_host, options, callback) => callback(null, options.all ? [{ address, family: 4 }] : address, 4) });
      candidates.push(current);
      current.on('error', () => {});
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { current.destroy(); reject(new Error('Handshake timeout')); }, 3500);
        current.once('connect', () => { clearTimeout(timer); resolve(current); });
        current.once('error', error => { clearTimeout(timer); reject(error); });
        current.once('close', () => { clearTimeout(timer); reject(new Error('Handshake closed')); });
      });
    });
    let ready;
    try { ready = await Promise.any(attempts); }
    finally { for (const current of candidates) if (current !== ready) current.destroy(); }
    session = ready;
    responseAt.set(ready, Date.now());
    ready.on('goaway', () => { if (session === ready) session = null; });
    ready.once('close', () => { if (session === ready) session = null; });
    return ready;
  })().finally(() => { pendingConnection = null; });
  return pendingConnection;
}

setInterval(() => {
  if (session && !session.closed && !session.destroyed && !session.connecting) {
    const active = session;
    const timer = setTimeout(() => active.destroy(), 5000);
    active.ping(error => { clearTimeout(timer); if (error) active.destroy(); });
  }
}, 25_000).unref();

createServer(async (req, res) => {
  if (req.url === '/health') { res.writeHead(200).end('ready'); return; }
  if (!req.url?.startsWith('/api/') || req.url.includes('\\')) { res.writeHead(404).end(); return; }
  if (req.headers.upgrade) { res.writeHead(426).end(); return; }
  const headers = { ':method': req.method, ':path': req.url, 'x-ong-bridge-token': token };
  for (const [name, value] of Object.entries(req.headers)) if (!blocked.has(name) && value !== undefined) headers[name] = value;
  let stream;
  const fail = () => {
    if (res.writableEnded || res.destroyed) return;
    if (res.headersSent) { res.destroy(); return; }
    if (!res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end('{"error":"账号连接正在恢复，请重试。"}');
  };
  try {
    const ready = await connection();
    if (res.destroyed) return;
    stream = ready.request(headers);
  }
  catch { fail(); return; }
  const activeSession = stream.session;
  const timer = setTimeout(() => {
    stream.close();
    if (Date.now() - (responseAt.get(activeSession) || 0) >= 9000) activeSession.destroy();
    fail();
  }, 9000);
  stream.once('response', incoming => {
    responseAt.set(activeSession, Date.now());
    const outgoing = {};
    for (const [name, value] of Object.entries(incoming)) if (!name.startsWith(':') && !blocked.has(name)) outgoing[name] = value;
    res.writeHead(incoming[':status'], outgoing);
    stream.pipe(res);
  });
  stream.once('error', fail);
  stream.once('close', () => clearTimeout(timer));
  req.on('error', () => stream.close());
  res.on('close', () => { if (!res.writableFinished) stream.close(); });
  req.pipe(stream);
}).listen(Number(process.env.ONG_ACCOUNT_PORT || 8771), process.env.ONG_ACCOUNT_HOST || '0.0.0.0', () => console.log('Persistent account relay ready'));
