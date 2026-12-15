import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  ALL_ALLOWED_FILE_TYPES,
  type CheckedFile,
  cleanFileName,
  detectFileType as detectSharedFileType,
  extensionOf,
  MAX_FILE_NAME_LENGTH,
  type MediaCategory,
  SAME_MIME_TYPE,
  type UploadedPart,
} from '../storage/file-validation.js';

export { cleanFileName, MAX_FILE_NAME_LENGTH };
export type { CheckedFile, MediaCategory, UploadedPart };

/** SCRUM-48. Which files a support message may carry. No file system, no database. */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export const TOO_MANY_FILES = `You can attach at most ${MAX_FILES} files to a message.`;
export const TOO_LARGE =
  'Images and PDFs can be at most 10 MB each, videos 25 MB.';
const ALLOWED =
  'Attach a JPG, PNG or WebP image, a PDF, or an MP4 or WebM video.';

/** What the first bytes show, or null for anything that is not allowed. */
export function detectFileType(data: Buffer) {
  return detectSharedFileType(data, ALL_ALLOWED_FILE_TYPES);
}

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
      ? (SAME_MIME_TYPE[declared] ?? declared)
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
