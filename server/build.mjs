import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const scripts = ['engine', 'view', 'arena3d', 'audio', 'game', 'online', 'vendor/three.module.min'];
const files = [
  ['/index.html', 'text/html; charset=utf-8'],
  ['/guide.html', 'text/html; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ...['fight', 'victory'].map(id => ['/sounds/' + id + '.mp3', 'audio/mpeg']),
  ...scripts.map(name => ['/' + name + '.js', 'text/javascript; charset=utf-8'])
];
const assets = Object.fromEntries(await Promise.all(files.map(async ([path, type]) => {
  const binary = type === 'audio/mpeg';
  const content = binary ? (await readFile(new URL('dist' + path, root))).toString('base64') : await read('dist' + path);
  return [path, { type, content, binary }];
})));
const engine = await read('dist/engine.js');
const api = await read('server/api.mjs');

await mkdir(new URL('dist/server/', root), { recursive: true });
await writeFile(new URL('dist/server/index.js', root), `${engine}
${api}
const assets = ${JSON.stringify(assets)};
const api = createApi(globalThis.OngEngine, { iterations: 100000, requirePepper: true });
const sitesOrigin = 'https://pig-ong-arena.inquisitivefjord5.chatgpt.site';
async function authenticateSites(path, fields) {
  try {
    const result = await fetch(sitesOrigin + '/api/' + path, { method: 'POST', redirect: 'error',
      headers: { Origin: sitesOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(fields), signal: AbortSignal.timeout(6500) });
    if (result.ok) return result.json();
    if (result.status === 401) return null;
  } catch { /* Forward a generic availability error without details or credentials. */ }
  throw Object.assign(new Error('Sites 旧账号暂时无法校验，请稍后再试。'), { status: 503 });
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return api(request, env.DB, env.ONG_PASSWORD_PEPPER, {
      ecs: env.ONG_LEGACY_ECS_PEPPER
    }, env.ONG_LEGACY_SITES_AUTH === '1' ? authenticateSites : null, env.ONG_ECS_PROOF_KEY);
    const key = path === '/' ? '/index.html' : path;
    const asset = Object.hasOwn(assets, key) && assets[key];
    if (!asset || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
    const body = request.method === 'HEAD' ? null : asset.binary
      ? Uint8Array.from(atob(asset.content), character => character.charCodeAt(0))
      : asset.content;
    return new Response(body, { headers: {
      'Content-Type': asset.type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    } });
  }
};
`);
