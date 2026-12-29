import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { onerHome } from './workspace.mjs';

export const mediaTypes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };
export const maxUpload = 50 * 1024 * 1024;

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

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

export const mediaExtension = (type, bytes) => {
  const ext = Object.keys(mediaTypes).find(ext => mediaTypes[ext] === type);
  return ext && matchesType(ext, bytes) ? ext : undefined;
};
export const unsupported = { status: 415, error: 'Choose a supported image or video file.' };

export function saveProjectMedia(root, type, bytes) {
  const ext = mediaExtension(type, bytes);
  if (!ext) return unsupported;
  const name = hash(bytes) + '.' + ext;
  const target = join(directory(root, ['media'], true), name);
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
  return { href: '/project-media/personal/' + name };
}

/** The file name in an address a record holds, such as /files/… or /project-media/personal/…. */
export const fileIn = address => /(?:^|\/)([a-f0-9]{64}(?:\.[a-z0-9]{1,8})?)(?:[?#].*)?$/.exec(address)?.[1];

/** The type a file's own name gives it, if it is an image or a video. */
export const typeOf = name => mediaTypes[/\.(\w+)$/.exec(name)?.[1].toLowerCase().replace('jpeg', 'jpg')];

// Folders are compared as the disk knows them: one can be spelled in several ways, such as in another case on macOS.
function inOnerHome(file) {
  const home = statSync(onerHome(), { throwIfNoEntry: false });
  for (let folder = dirname(file); home; folder = dirname(folder)) {
    const { dev, ino } = statSync(folder);
    if (dev === home.dev && ino === home.ino) return true;
    if (folder === dirname(folder)) return false;
  }
}

/** The bytes of a file an agent names on this computer, or an error to answer with. */
export function readUpload(path) {
  let file, stat;
  try { file = realpathSync(path); stat = statSync(file); } catch (error) { return { error: `Cannot read ${path}: ${error.code}.` }; }
  if (!stat.isFile() || !stat.size) return { error: `${path} is not a file with content.` };
  if (stat.size > maxUpload) return { error: 'File exceeds 50 MiB.' };
  const bytes = readFileSync(file);
  // Pictures of personal records live there too, and may go into another record.
  if (inOnerHome(file) && !Object.values(mediaTypes).some(type => mediaExtension(type, bytes))) return { error: `${path} is one of Oner's own files. Of those only images and videos can be attached.` };
  return { bytes };
}

// Model APIs refuse an image over 5 MB as base64, and one refused image can stop a whole conversation.
const maxShownImage = 3_750_000;

/** A stored file as an agent gets it: where it is, and the image itself when a model takes it. */
export function openMedia(path) {
  const { size } = lstatSync(path);
  const contentType = typeOf(path);
  const bytes = contentType.startsWith('image/') && size <= maxShownImage ? readFileSync(path) : null;
  const shown = bytes && mediaExtension(contentType, bytes);
  return { contentType, size, path, note: shown ? 'The image follows this text in the same answer. If you see only this text, open the file at path.' : 'This file is not shown here. Open it at path.',
    ...(shown && { image: { data: bytes.toString('base64'), mimeType: contentType } }) };
}
