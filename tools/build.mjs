import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { packPluginArchive } from './pack.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const manifest = JSON.parse(await readFile(path.join(src, 'manifest.json'), 'utf8'));

// Never silently include editor backups or private files in the release.
const files = ['manifest.json', 'entry.mjs', 'DownloadPage.qml', 'icon.svg', 'README.md', 'LICENSE'];
assert.deepEqual((await readdir(src)).sort(), files.sort());
assert.equal(manifest.id, 'echo-music-download-next');
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);

await mkdir(dist, { recursive: true });
const name = `${manifest.id}-${manifest.version}.echomod`;
const { sha256 } = await packPluginArchive(src, path.join(dist, name));
const checksum = `${sha256}  ${name}\n`;
await writeFile(path.join(dist, 'SHA256SUMS.txt'), checksum);
console.log(checksum.trim());
