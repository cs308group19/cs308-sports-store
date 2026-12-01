/**
 * SCRUM-48. Choosing files to attach. The limits are the backend's
 * (backend/src/support/support.files.ts), which also checks what is inside each file: these
 * checks only save a wasted upload. No React, no browser.
 */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export type FileCategory = "image" | "pdf" | "video";

const TYPES: Record<string, { mimeType: string; category: FileCategory }> = {
  jpg: { mimeType: "image/jpeg", category: "image" },
  jpeg: { mimeType: "image/jpeg", category: "image" },
  png: { mimeType: "image/png", category: "image" },
  webp: { mimeType: "image/webp", category: "image" },
  pdf: { mimeType: "application/pdf", category: "pdf" },
  mp4: { mimeType: "video/mp4", category: "video" },
  webm: { mimeType: "video/webm", category: "video" },
};

/** For the file picker. */
export const FILE_ACCEPT = [
  ...Object.keys(TYPES).map((extension) => `.${extension}`),
  ...new Set(Object.values(TYPES).map((type) => type.mimeType)),
].join(",");

export const ALLOWED_TYPES: ReadonlySet<string> = new Set(
  Object.values(TYPES).map((type) => type.mimeType),
);

/** What the checks need of a File. */
export interface FileLike {
  name: string;
  size: number;
}

const typeOf = (name: string) => {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return Object.prototype.hasOwnProperty.call(TYPES, extension) ? TYPES[extension] : null;
};

export function categoryOf(name: string): FileCategory | null {
  return typeOf(name)?.category ?? null;
}

/** Why this file cannot be attached, or null. */
export function fileProblem(file: FileLike): string | null {
  const category = categoryOf(file.name);
  if (!category) {
    return `"${file.name}" can't be attached. Choose a JPG, PNG or WebP image, a PDF, or an MP4 or WebM video.`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  const limit = category === "video" ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
  if (file.size > limit) {
    return `"${file.name}" is too large: ${formatBytes(file.size)}. Images and PDFs can be at most 10 MB, videos 25 MB.`;
  }
  return null;
}

/**
 * The files to send after the person picked or dropped more. The good ones are added, up to
 * three; `problem` says why the first of the others was left out.
 */
export function addFiles<T extends FileLike>(
  current: readonly T[],
  incoming: readonly T[],
): { files: T[]; problem: string | null } {
  const files = [...current];
  let problem: string | null = null;
  for (const file of incoming) {
    const wrong =
      fileProblem(file) ??
      (files.length >= MAX_FILES
        ? `You can attach at most ${MAX_FILES} files to a message.`
        : null);
    if (wrong) problem ??= wrong;
    else files.push(file);
  }
  return { files, problem };
}

/** "820 B", "14 KB", "2.4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = bytes / 1024;
  if (kilobytes < 1023.5) return `${Math.round(kilobytes)} KB`;
  // Rounded up, so a file just over a limit never reads as the limit itself.
  const megabytes = Math.ceil((kilobytes / 1024) * 10) / 10;
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  image: "Image",
  pdf: "PDF",
  video: "Video",
};

/** Under the composer while files are on their way. `progress` is 0 to 1, null while unknown. */
export function uploadLabel(progress: number | null): string {
  if (progress === null) return "Uploading…";
  // All sent: the server is still checking and saving.
  if (progress >= 1) return "Saving…";
  return `Uploading ${Math.floor(progress * 100)}%`;
}

/** Said when files wait for the text that has to go with them. */
export function needsTextHint(files: number, text: string): string | null {
  if (files === 0 || text.trim()) return null;
  return files === 1 ? "Add a message to send your file." : "Add a message to send your files.";
}

/** Whether a drag carries files, as opposed to text or a link. */
export function carriesFiles(types: ArrayLike<string> | null | undefined): boolean {
  return Array.from(types ?? []).includes("Files");
}
