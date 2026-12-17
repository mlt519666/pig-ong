import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const out = new URL('../.ong-data/taptap-build/game/', import.meta.url);
const apiBase = (process.env.ONG_TAPTAP_API_BASE || 'https://8.134.14.88:8082/taptap-api').replace(/\/+$/, '');
const assets = [
  'index.html', 'guide.html', 'style.css', 'engine.js', 'view.js', 'arena3d.js',
  'audio.js', 'game.js', 'online.js', 'tutorial.js', 'vendor/three.module.min.js',
  'sounds/fight.mp3', 'sounds/victory.mp3'
];

const configJs = `globalThis.ONG_CONFIG = ${JSON.stringify({
  apiBase,
  authMode: 'bearer',
  authClient: 'h5',
  privacyPolicyUrl: 'privacy.html',
  allowFileProtocol: true
}, null, 2)};\n`;

for (const name of assets) {
  let data = await readFile(new URL('dist/' + name, root));
  if (name === 'index.html') {
    const html = data.toString('utf8');
    const anchor = '<script defer src="online.js"></script>';
    if (!html.includes(anchor)) throw new Error('Build anchor missing in dist/index.html: ' + anchor);
    data = Buffer.from(html.replace(anchor, '<script defer src="config.js"></script>\n  ' + anchor));
  }
  await mkdir(new URL('.', new URL(name, out)), { recursive: true });
  await writeFile(new URL(name, out), data);
}
await writeFile(new URL('config.js', out), configJs, 'utf8');
await writeFile(new URL('privacy.html', out), await readFile(new URL('privacy.html', import.meta.url)));
console.log('Built isolated TapTap H5 assets at', fileURLToPath(out), '-> API:', apiBase);
