import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { commit } from './lock.mjs';
import { read, workFolder } from './project-storage.mjs';
import { workspaceRoot } from './workspace.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const slot = key => 'image-' + hash(key);
const invalid = { status: 400, reason: 'image', error: 'Choose a PNG up to 1 MiB and 2048 pixels per side.' };
const stale = { status: 409, reason: 'image', error: 'This image changed. Check the latest version before replacing it.' };

export const imageAction = action => action === 'logo' || action === 'avatar';

export function privateImageRevision(root = workspaceRoot()) {
  const folder = workFolder(root);
  const entries = [];
  let names;
  try { names = readdirSync(folder); }
  catch (error) {
    if (error.code === 'ENOENT') return hash(JSON.stringify(entries));
    return hash(JSON.stringify([['unavailable', error.code]]));
  }
  for (const name of names.filter(name => /^image-[a-f0-9]{64}\.json$/.test(name)).sort()) {
    try {
      const stat = lstatSync(join(folder, name));
      if (stat.isFile()) entries.push([name, stat.size, stat.mtimeMs, stat.ino]);
    } catch (error) {
      if (error.code !== 'ENOENT') entries.push([name, 'unavailable', error.code]);
    }
  }
  return hash(JSON.stringify(entries));
}

// Node 20 has no zlib.crc32. Check the chunk before it can replace a working image.
function checksum(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

export function decodeImage(image) {
  if (typeof image !== 'string' || image.length > 1398104) return;
  const bytes = Buffer.from(image, 'base64');
  if (bytes.length > 1048576 || bytes.length < 57 || bytes.toString('base64') !== image ||
      bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      bytes.readUInt32BE(8) !== 13 || checksum(bytes.subarray(12, 29)) !== bytes.readUInt32BE(29) ||
      bytes.subarray(-12).toString('hex') !== '0000000049454e44ae426082') return;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 2048 || height > 2048) return;
  const depth = bytes[24], channels = [1, 0, 3, 1, 2, 0, 4][bytes[25]];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || (channels > 1 && depth < 8) ||
      (bytes[25] === 3 && depth === 16) || bytes[26] || bytes[27] || bytes[28] > 1) return;
  const chunks = [];
  for (let offset = 33; offset < bytes.length - 12;) {
    const end = offset + 12 + bytes.readUInt32BE(offset);
    if (end > bytes.length - 12 || checksum(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return;
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(bytes.subarray(offset + 8, end - 4));
    offset = end;
  }
  try {
    const pixels = inflateSync(Buffer.concat(chunks), { maxOutputLength: height * (width * 8 + 16) });
    if (!pixels.length) return;
    if (!bytes[28]) {
      const row = 1 + Math.ceil(width * channels * depth / 8);
      if (row * height !== pixels.length) return;
      for (let i = 0; i < pixels.length; i += row) if (pixels[i] > 4) return;
    }
    return bytes;
  } catch { return; }
}

function reference(key, entry) {
  if (!entry || typeof entry.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(entry.revision) ||
      entry.digest !== null && (typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digest))) return null;
  const { revision, digest } = entry;
  return { revision, ...(digest && { src: '/project-images/personal/' + slot(key) + '/' + revision }) };
}

function privateImage(root, key, warnings) {
  try { return reference(key, JSON.parse(read(join(root, slot(key) + '.json')))); }
  catch {
    warnings.push('Could not read a personal image on this device.');
    return null;
  }
}

export function privateLogo(root, project, warnings) {
  return privateImage(root, 'logo:' + project, warnings);
}

export function privateImages(root, projects, warnings) {
  for (const project of projects) project.logo ??= privateLogo(root, project.id, warnings);
  return privateImage(root, 'avatar', warnings);
}

export function changeImage(root, body, project) {
  const { action, image, previous, operation, uuid } = body;
  const key = action === 'logo' ? 'logo:' + project : 'avatar';
  const file = join(root, slot(key) + '.json');
  const raw = read(file);
  let current = null;
  if (raw !== null) {
    try { current = JSON.parse(raw); } catch { current = null; }
  }
  if (!reference(key, current)) current = null;
  const bytes = image === null ? null : decodeImage(image);
  if (bytes === undefined) return invalid;
  const entry = { revision: operation, digest: bytes && hash(bytes) };
  const result = { uuid };
  if (current?.revision === operation) return current.digest === entry.digest ? result : stale;
  if ((current?.revision ?? null) !== previous) return stale;
  const next = JSON.stringify({ ...entry, image });
  return commit([{ file, raw, next }], [file + '.lock']) ? result : stale;
}

// The person's picture on this computer beside the one of their Oner Cloud account. `sent` marks a picture the account
// has had, so one removed there does not come back from here.
export function unsentAvatar(root = workFolder(workspaceRoot())) {
  try {
    const { image, sent } = JSON.parse(read(join(root, slot('avatar') + '.json')));
    return sent ? undefined : image;
  } catch { return; }
}

export function keepAvatar(image, root = workFolder(workspaceRoot())) {
  const file = join(root, slot('avatar') + '.json');
  const next = JSON.stringify({ revision: randomUUID(), digest: image && hash(Buffer.from(image, 'base64')), image, sent: true });
  return commit([{ file, raw: read(file), next }], [file + '.lock']);
}

export function projectImage(path) {
  const match = /^personal\/(image-[a-f0-9]{64})\/([a-f0-9-]{36})$/.exec(path);
  if (!match) return;
  const [, id, revision] = match;
  let record;
  try { record = JSON.parse(read(join(workFolder(workspaceRoot()), id + '.json'))); }
  catch { return; }
  if (record?.revision !== revision || !record.image) return;
  const bytes = Buffer.from(record.image, 'base64');
  if (hash(bytes) === record.digest) return bytes;
}
