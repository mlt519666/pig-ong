import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const buildDir = new URL('../.ong-data/taptap-build/', import.meta.url);
const out = new URL('game/', buildDir);
const zipOut = new URL('pig-ong-taptap-h5.zip', buildDir);
const apiBase = (process.env.ONG_TAPTAP_API_BASE || 'https://8.134.14.88:8082/taptap-api').replace(/\/+$/, '');
const assets = [
  'index.html', 'guide.html', 'style.css', 'engine.js', 'view.js', 'arena3d.js',
  'audio.js', 'game.js', 'online.js', 'tutorial.js', 'vendor/three.module.min.js',
  'sounds/fight.mp3', 'sounds/victory.mp3',
  'models/pig_eggy.glb', 'models/pig_accessories.glb'
];

const configJs = `globalThis.ONG_CONFIG = ${JSON.stringify({
  apiBase,
  authMode: 'bearer',
  authClient: 'h5',
  privacyPolicyUrl: 'privacy.html',
  allowFileProtocol: true
}, null, 2)};\n`;

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildPosixZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    if (name.includes('\\')) throw new Error('ZIP entry must use POSIX forward slashes: ' + name);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const body = useDeflate ? compressed : data;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // Unix creator
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const zipEntries = [];
for (const name of assets) {
  let data = await readFile(new URL('dist/' + name, root));
  if (name === 'index.html') {
    const html = data.toString('utf8');
    const anchor = '<script defer src="game.js"></script>';
    if (!html.includes(anchor)) throw new Error('Build anchor missing in dist/index.html: ' + anchor);
    data = Buffer.from(html.replace(anchor,
      '<script defer src="config.js"></script>\n  <script defer src="reward-video.js"></script>\n  ' + anchor));
  }
  await mkdir(new URL('.', new URL(name, out)), { recursive: true });
  await writeFile(new URL(name, out), data);
  zipEntries.push({ name: 'game/' + name, data });
}
const configBuf = Buffer.from(configJs, 'utf8');
await writeFile(new URL('config.js', out), configBuf);
zipEntries.push({ name: 'game/config.js', data: configBuf });

const privacyBuf = await readFile(new URL('privacy.html', import.meta.url));
await writeFile(new URL('privacy.html', out), privacyBuf);
zipEntries.push({ name: 'game/privacy.html', data: privacyBuf });

const rewardVideoBuf = await readFile(new URL('reward-video.js', import.meta.url));
await writeFile(new URL('reward-video.js', out), rewardVideoBuf);
zipEntries.push({ name: 'game/reward-video.js', data: rewardVideoBuf });

zipEntries.sort((a, b) => a.name.localeCompare(b.name));
const zipBuffer = buildPosixZip(zipEntries);
await writeFile(zipOut, zipBuffer);
console.log('Built isolated TapTap H5 assets at', fileURLToPath(out), '-> API:', apiBase);
console.log('Built POSIX-slash TapTap ZIP at', fileURLToPath(zipOut), `(${zipEntries.length} files, ${zipBuffer.length} bytes)`);
