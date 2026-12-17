import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service.js';

export interface OpenedMediaObject {
  stream: Readable;
  size: number;
}

/**
 * Only keys created by the server are accepted: products/<id>/<32-hex>-<variant>.webp or
 * categories/<id>/<32-hex>-<variant>.webp. Prevents path traversal and arbitrary bucket writes.
 */
export const MEDIA_KEY_PATTERN =
  /^(?:products|categories)\/[0-9]+\/[0-9a-f]{32}-(?:thumb|card|full)\.webp$/;

export const DEFAULT_MEDIA_CACHE_SECONDS = 31_536_000;

export function isValidMediaKey(key: string): boolean {
  return MEDIA_KEY_PATTERN.test(key);
}

/**
 * Public catalogue media store (product and category photos). Local disk in dev/tests;
 * Supabase Storage public bucket in shared/production deployments.
 */
export abstract class MediaObjectStore {
  abstract put(
    key: string,
    data: Buffer,
    contentType: string,
    cacheControlSeconds?: number,
  ): Promise<void>;

  abstract removeMany(keys: string[]): Promise<void>;

  abstract publicUrl(key: string): string;

  /** Only local disk exposes streaming reads via GET /api/media; Supabase serves directly. */
  open?(_key: string): Promise<OpenedMediaObject | null>;
}

/** Stores processed catalogue variants on local disk under CATALOGUE_UPLOAD_DIR. */
export class LocalMediaObjectStore extends MediaObjectStore {
  constructor(readonly folder: string) {
    super();
  }

  override async put(key: string, data: Buffer): Promise<void> {
    if (!isValidMediaKey(key)) {
      throw new Error(`Refusing invalid media key: ${key}`);
    }
    const target = join(this.folder, key);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, data, { flag: 'wx', mode: 0o600 });
  }

  override async removeMany(keys: string[]): Promise<void> {
    for (const key of keys) {
      if (!isValidMediaKey(key)) continue;
      await rm(join(this.folder, key), { force: true });
    }
  }

  override publicUrl(key: string): string {
    return `/api/media/${key}`;
  }

  override async open(key: string): Promise<OpenedMediaObject | null> {
    if (!isValidMediaKey(key)) return null;
    let file;
    try {
      file = await open(join(this.folder, key), 'r');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const { size } = await file.stat();
      return { stream: file.createReadStream(), size };
    } catch (error) {
      await file.close();
      throw error;
    }
  }
}

/** Stores processed catalogue variants in the public Supabase Storage bucket. */
export class SupabaseMediaObjectStore extends MediaObjectStore {
  constructor(
    private readonly supabase: Pick<SupabaseAdminService, 'storage'>,
    readonly bucket: string,
  ) {
    super();
  }

  override async put(
    key: string,
    data: Buffer,
    contentType: string,
    cacheControlSeconds = DEFAULT_MEDIA_CACHE_SECONDS,
  ): Promise<void> {
    if (!isValidMediaKey(key)) {
      throw new Error(`Refusing invalid media key: ${key}`);
    }
    const { error } = await this.supabase.storage
      .from(this.bucket)
      .upload(key, data, {
        contentType,
        cacheControl: String(cacheControlSeconds),
        upsert: false,
      });
    if (error) {
      throw new Error(`Supabase Storage upload failed: ${error.message}`);
    }
  }

  override async removeMany(keys: string[]): Promise<void> {
    const valid = keys.filter(isValidMediaKey);
    if (valid.length === 0) return;
    const { error } = await this.supabase.storage
      .from(this.bucket)
      .remove(valid);
    if (error && !isNotFoundStorageError(error)) {
      throw new Error(`Supabase Storage delete failed: ${error.message}`);
    }
  }

  override publicUrl(key: string): string {
    return this.supabase.storage.from(this.bucket).getPublicUrl(key).data
      .publicUrl;
  }
}

export function isNotFoundStorageError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    status?: number;
    statusCode?: string | number;
    code?: string;
    message?: string;
  };
  return (
    candidate.status === 404 ||
    String(candidate.statusCode) === '404' ||
    candidate.code === 'NoSuchKey' ||
    /not found/i.test(candidate.message ?? '')
  );
}
