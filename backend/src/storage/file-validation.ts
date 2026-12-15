import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

export const MAX_FILE_NAME_LENGTH = 120;
export const MAX_CATALOGUE_IMAGE_BYTES = 5 * 1024 * 1024;
export const CATALOGUE_IMAGE_TOO_LARGE =
  'Catalogue images can be at most 5 MB.';
export const CATALOGUE_IMAGE_ALLOWED =
  'Upload a JPG, PNG or WebP image (at most 5 MB).';

export type MediaCategory = 'image' | 'pdf' | 'video';

/** A file as the multipart parser hands it over. */
export interface UploadedPart {
  originalname: string;
  /** What the sender's browser says it is. Never trusted on its own. */
  mimetype: string;
  buffer: Buffer;
}

/** A file that passed magic-byte, extension, MIME and size checks. */
export interface CheckedFile {
  fileName: string;
  mimeType: string;
  category: MediaCategory;
  data: Buffer;
}

export interface DetectedFileType {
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

export const IMAGE_FILE_TYPES: readonly DetectedFileType[] = [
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
];

export const ALL_ALLOWED_FILE_TYPES: readonly DetectedFileType[] = [
  ...IMAGE_FILE_TYPES,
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

/** What the first bytes show across all supported upload types, or null when unsupported. */
export function detectFileType(
  data: Buffer,
  allowed: readonly DetectedFileType[] = ALL_ALLOWED_FILE_TYPES,
): DetectedFileType | null {
  return allowed.find((type) => type.matches(data)) ?? null;
}

export const extensionOf = (name: string) =>
  name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';

/**
 * The name to show and to download under: no folders, no control or direction characters, and not
 * too long. Stored files always receive a random server-generated key.
 */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).at(-1) ?? '';
  const clean = base
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
    .trim();
  const characters = Array.from(clean);
  if (characters.length <= MAX_FILE_NAME_LENGTH) return clean || 'file';
  const extension = extensionOf(clean);
  const ending = extension && extension.length < 10 ? `.${extension}` : '';
  return `${characters.slice(0, MAX_FILE_NAME_LENGTH - ending.length).join('')}${ending}`;
}

/** Browsers' alternate MIME labels for the same format. */
export const SAME_MIME_TYPE: Readonly<Record<string, string>> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'application/x-pdf': 'application/pdf',
};

/**
 * Validates one product or category image upload strictly by its magic bytes, extension,
 * declared MIME type and byte size. Only JPG, PNG and WebP up to 5 MB pass.
 */
export function checkCatalogueImage(
  part: UploadedPart | undefined,
): CheckedFile {
  if (!part) {
    throw new BadRequestException(
      `An image file is required. ${CATALOGUE_IMAGE_ALLOWED}`,
    );
  }
  const fileName = cleanFileName(part.originalname);
  const data = part.buffer;
  if (data.length === 0) {
    throw new BadRequestException(`"${fileName}" is empty.`);
  }
  if (data.length > MAX_CATALOGUE_IMAGE_BYTES) {
    throw new PayloadTooLargeException(
      `"${fileName}" is too large. ${CATALOGUE_IMAGE_TOO_LARGE}`,
    );
  }
  const type = detectFileType(data, IMAGE_FILE_TYPES);
  if (!type) {
    throw new BadRequestException(
      `"${fileName}" is not a supported image. ${CATALOGUE_IMAGE_ALLOWED}`,
    );
  }
  const declared = (part.mimetype ?? '').toLowerCase();
  const says =
    declared && declared !== 'application/octet-stream'
      ? (SAME_MIME_TYPE[declared] ?? declared)
      : type.mimeType;
  if (
    !type.extensions.includes(extensionOf(fileName)) ||
    says !== type.mimeType
  ) {
    throw new BadRequestException(
      `"${fileName}" is really ${type.label}, and its name or type says otherwise. Upload it under a name ending in .${type.extensions[0]}.`,
    );
  }
  return {
    fileName,
    mimeType: type.mimeType,
    category: 'image',
    data,
  };
}
