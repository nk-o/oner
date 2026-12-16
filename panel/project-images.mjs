import { createHash } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { commit } from '../skills/oneshot/state-lock.mjs';
import { teamConnections } from './project-catalog.mjs';
import { read, readChanges, readWork, workFolder, workImage } from './project-storage.mjs';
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

function reference(key, entry, destination = 'personal') {
  if (!entry || typeof entry.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(entry.revision) ||
      entry.digest !== null && (typeof entry.digest !== 'string' || !/^[a-f0-9]{64}$/.test(entry.digest))) return null;
  const { revision, digest } = entry;
  return { revision, ...(digest && { src: '/project-images/' + destination + '/' + slot(key) + '/' + revision }) };
}

function imageEntries(images) {
  return images && typeof images === 'object' && !Array.isArray(images) ? images : {};
}

function logoKey(id, aliases, images) {
  const keys = [id, ...aliases].map(id => 'logo:' + id);
  return keys.find(key => reference(key, images?.[key])) ?? keys[0];
}

const avatarKey = writerKey => 'avatar:' + hash(writerKey);

export function teamAvatars(images, destination) {
  const avatars = new Map();
  for (const [key, entry] of Object.entries(imageEntries(images))) {
    if (!key.startsWith('avatar:') || typeof entry?.name !== 'string' || !entry.name) continue;
    const avatar = reference(key, entry, destination);
    if (!avatar?.src) continue;
    // Existing records identify assignees by display name. Ambiguous names keep initials.
    avatars.set(entry.name, avatars.has(entry.name) ? null : avatar);
  }
  return avatars;
}

export function teamImages(connection, projects, people, images, aliases) {
  const destination = connection.scope + '/' + connection.version;
  images = imageEntries(images);
  for (const project of projects) {
    const ids = aliases.filter(([, canonical]) => canonical === project.id).map(([alias]) => alias.split(':').at(-1));
    const key = logoKey(project.id.split(':').at(-1), ids, images);
    project.logo = project.shared ? reference(key, images[key], destination) : null;
  }
  if (!projects.some(project => project.shared)) return { avatars: {} };
  const avatars = teamAvatars(images, destination);
  for (const name of avatars.keys()) people.add(name);
  const key = avatarKey(connection.writerKey);
  return { avatars: Object.fromEntries(avatars), ownAvatar: reference(key, images[key], destination) };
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

export function changeImage(root, body, project, changes, aliases = [], writerKey) {
  const { action, image, previous, operation, uuid } = body;
  if (changes?.images !== undefined && (!changes.images || typeof changes.images !== 'object' || Array.isArray(changes.images))) {
    return { result: stale };
  }
  const key = action === 'logo' ? logoKey(project, aliases, changes?.images) :
    changes ? avatarKey(writerKey) : 'avatar';
  const file = join(root, slot(key) + '.json');
  const raw = changes ? null : read(file);
  let current = changes?.images?.[key];
  if (raw !== null) {
    try { current = JSON.parse(raw); } catch { current = null; }
  }
  if (!reference(key, current)) current = null;
  const bytes = image === null ? null : decodeImage(image);
  if (bytes === undefined) return { result: invalid };
  const entry = { revision: operation, digest: bytes && hash(bytes) };
  const result = { uuid };
  if (current?.revision === operation) return { result: current.digest === entry.digest ? result : stale };
  if ((current?.revision ?? null) !== previous) return { result: stale };
  if (changes) {
    if (action === 'avatar') entry.name = body.writer;
    (changes.images ??= {})[key] = entry;
    return { result, next: changes, image: { slot: slot(key), bytes } };
  }
  const next = JSON.stringify({ ...entry, image });
  return { result: commit([{ file, raw, next }], [file + '.lock']) ? result : stale };
}

export function projectImage(path) {
  const match = /^(?:personal|([a-f0-9]{64})\/([a-f0-9]{64}))\/(image-[a-f0-9]{64})\/([a-f0-9-]{36})$/.exec(path);
  if (!match) return;
  const [, scope, version, id, revision] = match;
  const root = workspaceRoot();
  if (!scope) {
    let record;
    try { record = JSON.parse(read(join(workFolder(root), id + '.json'))); }
    catch { return; }
    if (record?.revision !== revision || !record.image) return;
    const bytes = Buffer.from(record.image, 'base64');
    if (hash(bytes) === record.digest) return bytes;
    return;
  }
  const connection = teamConnections(root).get(scope);
  if (connection?.version !== version) return;
  const head = connection.readHead();
  if (!head) return;
  const { changes } = readChanges(connection.folder, true, readWork(connection.repo, head));
  const images = imageEntries(changes.images);
  const key = Object.keys(images).find(key => slot(key) === id);
  if (!key || !reference(key, images[key])?.src || images[key].revision !== revision) return;
  const projects = connection.team.projects(connection.team.publishedProjects(head));
  if (!projects.some(project => (key.startsWith('avatar:') || key === logoKey(project.id, project.aliases ?? [], images)) &&
      Object.keys(project.repos).some(connection.team.allowed))) return;
  const bytes = workImage(connection.repo, head, id + '.png');
  if (bytes && hash(bytes) === images[key].digest && connection.current()) return bytes;
}
