import { createHmac, pbkdf2, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const origin = 'https://8.134.14.88:8082';
const relay = process.env.ONG_ECS_RELAY_ORIGIN || 'https://pig-ong-ip-relay.pages.dev';
const { ONG_PASSWORD_PEPPER: pepper, ONG_ECS_BRIDGE_TOKEN: relayToken, ONG_ECS_PROOF_KEY: proofKey } = process.env;
if (!pepper || !relayToken || !proofKey) throw new Error('Configure the legacy verifier and both bridge secrets.');

const db = new DatabaseSync('/data/play.sqlite', { readOnly: true });
const accounts = db.prepare('SELECT salt,password_hash AS hash,iterations FROM accounts WHERE handle=?');
const recovery = db.prepare(`SELECT r.salt,r.answer_hash AS hash,r.iterations
  FROM accounts a JOIN account_recovery r ON r.account_id=a.id WHERE handle=?`);
const derive = promisify(pbkdf2);
const normalize = value => typeof value === 'string' ? value.trim().normalize('NFKC') : '';
let checks = 0;

async function proof(path, body) {
  if (body.origin !== 'ecs') return '';
  const handle = normalize(body.username).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const reset = path === '/api/recovery/reset';
  const supplied = reset ? normalize(body.answer) : password;
  if (!handle || !supplied || supplied.length > 128 || password.length > 128) return '';
  if (checks >= 4) throw Object.assign(new Error('登录操作繁忙，请稍后再试。'), { status: 429 });
  checks++;
  try {
    const row = (reset ? recovery : accounts).get(handle);
    const material = createHmac('sha256', pepper).update(supplied).digest();
    const key = await derive(material, row?.salt || '0'.repeat(32), row?.iterations || 600000, 32, 'sha256');
    if (!row || !timingSafeEqual(key, Buffer.from(row.hash, 'hex'))) return '';
    const time = Date.now();
    const values = reset ? ['recovery/reset', handle, supplied, password, time] : ['login', handle, supplied, time];
    const signature = createHmac('sha256', proofKey).update(JSON.stringify(values)).digest('hex');
    return time + '.' + signature;
  } finally {
    checks--;
  }
}

function reply(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error }));
}

createServer(async (req, res) => {
  const path = req.url;
  if (req.method !== 'POST' || !['/api/login', '/api/recovery/reset'].includes(path)) return reply(res, 404, '接口不存在。');
  if (req.headers.origin && req.headers.origin !== origin) return reply(res, 403, '请求来源无效。');
  if (!req.headers['content-type']?.startsWith('application/json')) return reply(res, 415, '请发送 JSON。');
  try {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 8192) return reply(res, 413, '请求太大。');
      chunks.push(chunk);
    }
    const json = Buffer.concat(chunks).toString();
    let input;
    try { input = JSON.parse(json); } catch { return reply(res, 400, '数据格式错误。'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(res, 400, '数据格式错误。');
    const verified = await proof(path, input);
    const headers = { 'Content-Type': 'application/json', Origin: origin, 'X-Ong-Bridge-Token': relayToken };
    if (req.headers.cookie) headers.Cookie = req.headers.cookie;
    if (verified) headers['X-Ong-Ecs-Proof'] = verified;
    const upstream = await fetch(relay + path, { method: 'POST', headers, body: json,
      redirect: 'error', signal: AbortSignal.timeout(10_000) });
    const outgoing = { 'Content-Type': upstream.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' };
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) outgoing['Set-Cookie'] = cookies;
    res.writeHead(upstream.status, outgoing);
    res.end(await upstream.text());
  } catch (error) {
    if (!error.status) console.error('ECS auth bridge request failed', path, error.name,
      error.cause?.code || error.code || '');
    if (!res.headersSent) reply(res, error.status || 502, error.status ? error.message : '登录服务暂时不可用，请稍后再试。');
    else if (!res.writableEnded) res.end();
  }
}).listen(8769, '0.0.0.0');
