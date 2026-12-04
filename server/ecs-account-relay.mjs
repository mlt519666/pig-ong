import { createServer } from 'node:http';
import { connect } from 'node:http2';
import { readFileSync } from 'node:fs';

const upstream = 'https://pig-ong-ip-relay.pages.dev';
const token = /X-Ong-Bridge-Token "([a-f0-9]{64})"/.exec(
  readFileSync(process.env.ONG_RELAY_CONFIG, 'utf8'))?.[1];
if (!token) throw Error('Configure the account relay credential.');
let session;
const blocked = new Set(['host', 'connection', 'upgrade', 'keep-alive', 'proxy-connection', 'transfer-encoding',
  'http2-settings', 'te', 'x-ong-bridge-token']);

function connection() {
  if (!session || session.closed || session.destroyed) {
    const current = connect(upstream, { family: 4 });
    session = current;
    const timer = setTimeout(() => current.destroy(), 4500);
    current.once('connect', () => clearTimeout(timer));
    current.on('error', () => {});
    current.on('goaway', () => { if (session === current) session = null; });
    current.once('close', () => { clearTimeout(timer); if (session === current) session = null; });
  }
  return session;
}

setInterval(() => {
  if (session && !session.closed && !session.destroyed && !session.connecting) {
    const active = session;
    const timer = setTimeout(() => active.destroy(), 5000);
    active.ping(error => { clearTimeout(timer); if (error) active.destroy(); });
  }
}, 25_000).unref();

createServer((req, res) => {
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
  try { stream = connection().request(headers); }
  catch { fail(); return; }
  const timer = setTimeout(() => { stream.close(); fail(); }, 17_000);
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
