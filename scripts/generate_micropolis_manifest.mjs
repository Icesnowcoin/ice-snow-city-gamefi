import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const assetDir = resolve(root, 'client/public/micropolis');
const releaseVersion = process.env.MICROPOLIS_CACHE_VERSION || '2026-10-18-1';
const names = ['micropolisengine.wasm', 'micropolisengine.data', 'snow.png'];
const assets = {};

for (const name of names) {
  const bytes = await readFile(resolve(assetDir, name));
  assets[name] = {
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const manifest = { schemaVersion: 1, releaseVersion, assets };
await writeFile(resolve(assetDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${resolve(assetDir, 'manifest.json')} for ${releaseVersion}`);
