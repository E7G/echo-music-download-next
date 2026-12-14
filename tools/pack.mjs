// Copyright (c) 2026 hoowhoami. MIT: see tools/LICENSE.
// Source: https://github.com/hoowhoami/EchoMusicNextPlugins/blob/64f00f6bba15572f825f2fb589145203baa3d5dc/packages/tools/archives.mjs (packing only).
import path from 'node:path';
import { readFile, writeFile, rename, readdir, stat } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';

// Deterministic ZIP container: UTF-8, regular files only, fixed DOS epoch.
// The host's existing bounded Rust extractor validates paths, CRC and budgets.
// No shell zip utility or Node runtime is required on the user's machine.
export async function packPluginArchive(directory, destination) {
  const names = [];
  const walk = async (relative = '') => {
    for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (name === '.echo-build.json') continue;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) names.push(name);
      else throw new Error(`Plugin archive accepts regular files only: ${name}`);
    }
  };
  await walk();
  names.sort();
  if (names.length > 4096) throw new Error('Plugin archive exceeds 4096 files');
  const chunks = [],
    central = [];
  let offset = 0,
    unpacked = 0;
  for (const name of names) {
    const filename = Buffer.from(name, 'utf8');
    const info = await stat(path.join(directory, name));
    if (unpacked + info.size > 128 * 1024 * 1024) throw new Error('Plugin contents exceed 128 MiB');
    const data = await readFile(path.join(directory, name));
    unpacked += data.length;
    if (unpacked > 128 * 1024 * 1024) throw new Error('Plugin contents exceed 128 MiB');
    const compressed = deflateRawSync(data, { level: 6 });
    const method = compressed.length < data.length ? 8 : 0;
    const payload = method === 8 ? compressed : data;
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(filename.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50);
    header.writeUInt16LE(0x314, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x800, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(33, 14);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(payload.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(filename.length, 28);
    const executable = info.mode & 0o111;
    header.writeUInt32LE(((0o100644 | executable) << 16) >>> 0, 38);
    header.writeUInt32LE(offset, 42);
    chunks.push(local, filename, payload);
    central.push(header, filename);
    offset += local.length + filename.length + payload.length;
  }
  const directoryBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...chunks, directoryBytes, end]);
  if (bytes.length > 128 * 1024 * 1024) throw new Error('Plugin archive exceeds 128 MiB');
  const temporary = `${destination}.${randomUUID()}.tmp`;
  await writeFile(temporary, bytes, { flag: 'wx' });
  await rename(temporary, destination);
  return { file: destination, sha256: createHash('sha256').update(bytes).digest('hex') };
}
