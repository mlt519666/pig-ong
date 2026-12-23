import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const scripts = ['engine', 'view', 'arena3d', 'audio', 'game', 'online', 'tutorial', 'vendor/three.module.min'];
const files = [
  ['/index.html', 'text/html; charset=utf-8'],
  ['/guide.html', 'text/html; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ['/models/pig_eggy.glb', 'model/gltf-binary'],
  ['/models/pig_accessories.glb', 'model/gltf-binary'],
  ...['fight', 'victory'].map(id => ['/sounds/' + id + '.mp3', 'audio/mpeg']),
  ...scripts.map(name => ['/' + name + '.js', 'text/javascript; charset=utf-8'])
];
const assets = Object.fromEntries(await Promise.all(files.map(async ([path, type]) => {
  const binary = type === 'audio/mpeg' || type === 'model/gltf-binary';
  const content = binary ? (await readFile(new URL('dist' + path, root))).toString('base64') : await read('dist' + path);
  return [path, { type, content, binary }];
})));
const engine = await read('dist/engine.js');
const api = await read('server/api.mjs');

await mkdir(new URL('dist/server/', root), { recursive: true });
await writeFile(new URL('dist/server/identity-providers.mjs', root), await read('server/identity-providers.mjs'));
await writeFile(new URL('dist/server/index.js', root), `${engine}
${api}
import { createIdentityProviders } from './identity-providers.mjs';
const assets = ${JSON.stringify(assets)};
const api = createApi(globalThis.OngEngine, { iterations: 100000, requirePepper: true, batchLogin: true });
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith('/api/')) return api(request, env.DB, env.ONG_PASSWORD_PEPPER, {
      ecs: env.ONG_LEGACY_ECS_PEPPER
    }, env.ONG_ECS_PROOF_KEY, createIdentityProviders(env), env.LIVE_ROOMS, env.ONG_ECS_LIVE_KEY,
    env.ONG_ECS_LIVE_ENABLED !== '0');
    const publicOrigin = (env.ONG_PUBLIC_ORIGIN || 'https://8.134.14.88:8082').replace(/\\/+$/, '');
    const publicWsOrigin = publicOrigin.replace(/^http/, 'ws');
    if (env.ONG_ECS_LIVE_KEY && ['GET', 'HEAD'].includes(request.method) && ['/', '/index.html', '/guide.html'].includes(path)) {
      return new Response(null, { status: 302, headers: { Location: publicOrigin + path + url.search, 'Cache-Control': 'no-store' } });
    }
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
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + publicWsOrigin + ' ' + new URL(request.url).origin.replace(/^https:/, 'wss:') + "; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    } });
  }
};
`);
