import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

/** SCRUM-48. Which files a support message may carry. No file system, no database. */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const MAX_FILE_NAME_LENGTH = 120;

export type MediaCategory = 'image' | 'pdf' | 'video';

export const TOO_MANY_FILES = `You can attach at most ${MAX_FILES} files to a message.`;
export const TOO_LARGE =
  'Images and PDFs can be at most 10 MB each, videos 25 MB.';
const ALLOWED =
  'Attach a JPG, PNG or WebP image, a PDF, or an MP4 or WebM video.';

/** A file as the multipart parser hands it over. */
export interface UploadedPart {
  originalname: string;
  /** What the sender's browser says it is. Never trusted on its own. */
  mimetype: string;
  buffer: Buffer;
}

/** A file that may be stored, under the type its first bytes show. */
export interface CheckedFile {
  fileName: string;
  mimeType: string;
  category: MediaCategory;
  data: Buffer;
}

interface FileType {
  mimeType: string;
  category: MediaCategory;
  label: string;
  extensions: string[];
  matches: (data: Buffer) => boolean;
}

const startsWith = (data: Buffer, bytes: number[], offset = 0) =>
  data.length >= offset + bytes.length &&
  bytes.every((byte, index) => data[offset + index] === byte);

const ascii = (data: Buffer, from: number, to: number) =>
  data.toString('latin1', from, to);

/**
 * The brands of MP4 video. Photos (HEIC, AVIF), QuickTime and audio files use the same kind of
 * header with other brands.
 */
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'iso7',
  'iso8',
  'iso9',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4VP',
  'mmp4',
  'dash',
  'MSNV',
]);

/**
 * An EBML variable-length number at `offset`: its width is one more than the leading zero bits of
 * the first byte. `marked` keeps the width bit, as element ids are written.
 */
function readVint(data: Buffer, offset: number, marked: boolean) {
  const first = data[offset];
  if (first === undefined || first === 0) return null;
  const width = Math.clz32(first) - 23;
  if (offset + width > data.length) return null;
  let value = marked ? first : first & (0xff >> width);
  for (let i = 1; i < width; i++) value = value * 256 + data[offset + i];
  return { value, next: offset + width };
}

const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];
const DOC_TYPE_ID = 0x4282;

/** WebM is Matroska with the document type "webm": a plain .mkv says "matroska". */
function isWebm(data: Buffer): boolean {
  if (!startsWith(data, EBML_MAGIC)) return false;
  const header = readVint(data, EBML_MAGIC.length, false);
  if (!header) return false;
  const end = Math.min(data.length, header.next + header.value);
  let offset = header.next;
  while (offset < end) {
    const id = readVint(data, offset, true);
    const size = id && readVint(data, id.next, false);
    if (!id || !size) return false;
    if (id.value === DOC_TYPE_ID) {
      return (
        ascii(data, size.next, size.next + size.value).replace(/\0+$/, '') ===
        'webm'
      );
    }
    offset = size.next + size.value;
  }
  return false;
}

const FILE_TYPES: FileType[] = [
  {
    mimeType: 'image/jpeg',
    category: 'image',
    label: 'a JPG image',
    extensions: ['jpg', 'jpeg'],
    matches: (data) => startsWith(data, [0xff, 0xd8, 0xff]),
  },
  {
    mimeType: 'image/png',
    category: 'image',
    label: 'a PNG image',
    extensions: ['png'],
    matches: (data) =>
      startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    mimeType: 'image/webp',
    category: 'image',
    label: 'a WebP image',
    extensions: ['webp'],
    // Sound (WAVE) and AVI files start with RIFF too.
    matches: (data) =>
      ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WEBP',
  },
  {
    mimeType: 'application/pdf',
    category: 'pdf',
    label: 'a PDF',
    extensions: ['pdf'],
    matches: (data) => ascii(data, 0, 5) === '%PDF-',
  },
  {
    mimeType: 'video/mp4',
    category: 'video',
    label: 'an MP4 video',
    extensions: ['mp4'],
    matches: (data) =>
      ascii(data, 4, 8) === 'ftyp' && MP4_BRANDS.has(ascii(data, 8, 12)),
  },
  {
    mimeType: 'video/webm',
    category: 'video',
    label: 'a WebM video',
    extensions: ['webm'],
    matches: isWebm,
  },
];

/** What the first bytes show, or null for anything that is not allowed. */
export function detectFileType(data: Buffer) {
  return FILE_TYPES.find((type) => type.matches(data)) ?? null;
}

const extensionOf = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';

/**
 * The name to show and to download under: no folders, no control or direction characters, and not
 * too long. The stored file has a random name of its own.
 */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).at(-1) ?? '';
  const clean = base
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
    .trim();
  // By code point, so a character is never cut in two.
  const characters = Array.from(clean);
  if (characters.length <= MAX_FILE_NAME_LENGTH) return clean || 'file';
  const extension = extensionOf(clean);
  const ending = extension && extension.length < 10 ? `.${extension}` : '';
  return `${characters.slice(0, MAX_FILE_NAME_LENGTH - ending.length).join('')}${ending}`;
}

/** Browsers' other names for a type. */
const SAME_TYPE: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'application/x-pdf': 'application/pdf',
};

/** Throws unless the contents, the name and what the browser says agree on an allowed type. */
function checkFile(part: UploadedPart): CheckedFile {
  const fileName = cleanFileName(part.originalname);
  const data = part.buffer;
  if (data.length === 0) {
    throw new BadRequestException(`"${fileName}" is empty.`);
  }
  const type = detectFileType(data);
  if (!type) {
    throw new BadRequestException(
      `"${fileName}" can't be attached. ${ALLOWED}`,
    );
  }
  const declared = part.mimetype.toLowerCase();
  const says =
    declared && declared !== 'application/octet-stream'
      ? (SAME_TYPE[declared] ?? declared)
      : type.mimeType;
  if (
    !type.extensions.includes(extensionOf(fileName)) ||
    says !== type.mimeType
  ) {
    throw new BadRequestException(
      `"${fileName}" is really ${type.label}, and its name or type says otherwise. Attach it under a name ending in .${type.extensions[0]}.`,
    );
  }
  const limit = type.category === 'video' ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
  if (data.length > limit) {
    throw new PayloadTooLargeException(
      `"${fileName}" is too large. ${TOO_LARGE}`,
    );
  }
  return {
    fileName,
    mimeType: type.mimeType,
    category: type.category,
    data,
  };
}

/** All the files of one message, or an error that says what is wrong with the first bad one. */
export function checkFiles(parts: UploadedPart[] = []): CheckedFile[] {
  if (parts.length > MAX_FILES) throw new BadRequestException(TOO_MANY_FILES);
  return parts.map(checkFile);
}
