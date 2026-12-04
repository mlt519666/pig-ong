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
const blocked = new Set(['host', 'connection', 'upgrade', 'keep-alive', 'proxy-connection', 'transfer-encoding',
  'http2-settings', 'te', 'x-ong-bridge-token']);

async function connection() {
  if (session && !session.closed && !session.destroyed && !session.connecting) return session;
  if (!pendingConnection) pendingConnection = (async () => {
    if (!addresses.length || Date.now() - resolvedAt > 60_000) {
      addresses = await resolve4(new URL(upstream).hostname);
      resolvedAt = Date.now();
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const address = addresses[nextAddress++ % addresses.length];
      const current = connect(upstream, { family: 4,
        lookup: (_host, options, callback) => callback(null, options.all ? [{ address, family: 4 }] : address, 4) });
      current.on('error', () => {});
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { current.destroy(); reject(new Error('Handshake timeout')); }, 2500);
          current.once('connect', () => { clearTimeout(timer); resolve(); });
          current.once('error', error => { clearTimeout(timer); reject(error); });
        });
        session = current;
        current.on('goaway', () => { if (session === current) session = null; });
        current.once('close', () => { if (session === current) session = null; });
        return current;
      } catch (error) { current.destroy(); if (attempt === 1) throw error; }
    }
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
  const timer = setTimeout(() => { stream.session?.destroy(); stream.close(); fail(); }, 6500);
  stream.once('response', incoming => {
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
}).listen(Number(process.env.ONG_ACCOUNT_PORT || 8771), '0.0.0.0', () => console.log('Persistent account relay ready'));
