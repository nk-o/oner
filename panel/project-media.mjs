import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TeamRefusal } from '../skills/oneshot/team.mjs';

export const mediaTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
export const maxUpload = 50 * 1024 * 1024;

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const openFile = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function matchesType(ext, bytes) {
  const text = (start, end) => bytes.toString('latin1', start, end);
  switch (ext) {
    case 'png':
      return bytes.length >= 45 && text(0, 8) === '\x89PNG\r\n\x1a\n' && text(12, 16) === 'IHDR' &&
        bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'));
    case 'jpg':
      return bytes.length >= 5 && text(0, 3) === '\xff\xd8\xff' && bytes.subarray(-2).equals(Buffer.from('ffd9', 'hex'));
    case 'webp':
      return bytes.length >= 20 && text(0, 4) === 'RIFF' && /^WEBPVP8[ LX]$/.test(text(8, 16)) &&
        bytes.readUInt32LE(4) === bytes.length - 8;
    case 'gif':
      return bytes.length >= 14 && /^GIF8[79]a$/.test(text(0, 6)) && bytes.at(-1) === 0x3b;
    case 'webm':
      return bytes.length >= 12 && bytes.readUInt32BE(0) === 0x1a45dfa3;
    case 'mp4':
    case 'mov': {
      // ISO media can use a 64-bit box length, or a zero length for the final box.
      let offset = 0;
      let header = false, media = false;
      while (offset + 8 <= bytes.length) {
        const type = text(offset + 4, offset + 8);
        const length = bytes.readUInt32BE(offset);
        const minimum = length === 1 ? 16 : 8;
        if (offset + minimum > bytes.length) return false;
        const size = length === 1 ? Number(bytes.readBigUInt64BE(offset + 8)) : length || bytes.length - offset;
        if (size < minimum || size > bytes.length - offset) return false;
        header ||= type === 'ftyp' || ext === 'mov' && type === 'moov';
        media ||= type === 'mdat' && size > minimum;
        offset += size;
      }
      return offset === bytes.length && header && media;
    }
  }
}

function directory(root, parts, create = false) {
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const part of parts) {
    root = join(root, part);
    if (create) {
      try { mkdirSync(root, { mode: 0o700 }); } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const stat = lstatSync(root, { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error('Expected a private media directory.');
  }
  return root;
}

const staged = ({ scope, team }, name) => ['media-drafts', scope, team, name];

export function saveProjectMedia(root, binding, type, bytes) {
  const ext = Object.keys(mediaTypes).find(ext => mediaTypes[ext] === type);
  if (!ext || !matchesType(ext, bytes)) return { status: 415, error: 'Choose a supported image or video file.' };
  const name = hash(bytes) + '.' + ext;
  const dir = directory(root, binding.team ? [...staged(binding, name), binding.project] : ['media'], true);
  const target = join(dir, binding.team ? hash(binding.uuid) : name);
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
  return { href: '/project-media/' + (binding.team ? 'team/' : 'personal/') + name };
}

export function previewProjectMedia(root, connection, projects, name) {
  for (const { id, repos } of projects) {
    if (!Object.keys(repos).some(connection.team.allowed)) continue;
    const dir = directory(root, [...staged({ scope: connection.scope, team: connection.version }, name), id]);
    if (!dir) continue;
    const file = readdirSync(dir, { withFileTypes: true }).find(entry => entry.isFile() && /^[a-f0-9]{64}$/.test(entry.name));
    if (file) return join(dir, file.name);
  }
}

// Match editor links and embeds. Code, escaped punctuation and HTML comments are literal text.
const markdown = /<!--[^]*?(?:-->|$)|\\[^\r\n]|(?<!`)(?<ticks>`+)(?!`)[^]*?(?<!`)\k<ticks>(?!`)|!?\[(?:\\.|[^\[\]\\\r\n])*\]\([ \t]*<?\/project-media\/(?:(?<team>team)\/(?:(?<scope>[a-f0-9]{64})\/)?|personal\/)(?<name>[a-f0-9]{64}\.(?:png|jpg|webp|gif|mp4|webm|mov))(?:[?#][^\s<>()]*)?>?(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)/g;

export function projectMediaLinks(description) {
  let fence;
  const active = [];
  for (const line of description.split(/\r\n?|\n/)) {
    const marker = /^(?:[ \t]*>[ \t]*)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker) fence = marker[1];
    else active.push(line);
  }
  const refs = new Map();
  for (const { groups } of active.join('\n').matchAll(markdown)) {
    if (!groups.name) continue;
    const ref = { team: Boolean(groups.team), scope: groups.scope, name: groups.name };
    refs.set(JSON.stringify(ref), ref);
  }
  return [...refs.values()];
}

export function* projectMediaFiles(root, binding, description, previous, published) {
  const key = ({ team, scope, name }) => [team, team && (scope ?? binding.scope), name].join('/');
  const before = new Set(projectMediaLinks(previous).map(key));
  const names = new Set();
  for (const ref of projectMediaLinks(description)) {
    if (before.has(key(ref))) continue;
    if (!ref.team || ref.scope && ref.scope !== binding.scope) {
      throw new TeamRefusal('This file belongs to a different destination. Add it to the team record again.');
    }
    const { name } = ref;
    if (names.has(name)) continue;
    names.add(name);
    const dir = directory(root, [...staged(binding, name), binding.project]);
    const file = dir && join(dir, hash(binding.uuid));
    const stat = file && lstatSync(file, { throwIfNoEntry: false });
    if (!stat && published(name)) continue;
    if (!stat?.isFile() || stat.size > maxUpload) {
      throw new TeamRefusal('A file is unavailable for this record. Add it again before sharing.');
    }
    const fd = openSync(file, openFile);
    let bytes;
    try {
      if (!fstatSync(fd).isFile()) throw new TeamRefusal('A file changed before delivery. Add it again before sharing.');
      const buffer = Buffer.allocUnsafe(stat.size + 1);
      let size = 0;
      while (size < buffer.length) {
        const count = readSync(fd, buffer, size, buffer.length - size, null);
        if (!count) break;
        size += count;
      }
      if (size !== stat.size) throw new TeamRefusal('A file changed before delivery. Add it again before sharing.');
      bytes = buffer.subarray(0, size);
    } finally {
      closeSync(fd);
    }
    if (hash(bytes) !== name.split('.')[0]) throw new TeamRefusal('A file changed before delivery. Add it again before sharing.');
    yield { name, bytes };
  }
}
