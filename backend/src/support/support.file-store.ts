import { randomBytes } from 'node:crypto';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isNotFoundStorageError } from '../storage/media-object-store.js';
import type { SupabaseAdminService } from '../supabase/supabase-admin.service.js';

export interface StoredFile {
  stream: Readable;
  size: number;
}

export interface SignedFileUrl {
  url: string;
  expiresInSeconds: number;
}

export const SUPPORT_SIGNED_URL_TTL_SECONDS = 60;

/**
 * SCRUM-48. Where attached files are kept. Only the routes of the API reach them. Both local disk
 * (dev/tests) and the private Supabase Storage bucket implement this contract.
 */
export abstract class SupportFileStore {
  /** Saves a new file and returns the key it is found under. */
  abstract put(data: Buffer, mimeType: string): Promise<string>;
  /** The file, or null when the store does not have it. */
  abstract open(key: string): Promise<StoredFile | null>;
  /** Removes a file. One that is not there is not an error. */
  abstract remove(key: string): Promise<void>;
  /** Optional short-lived signed URL for direct CDN delivery from a private bucket. */
  signUrl?(
    key: string,
    options: { expiresInSeconds: number; downloadFileName?: string },
  ): Promise<SignedFileUrl | null>;
}

const KEY = /^[0-9a-f]{48}$/;

/** Files in a folder on the server's disk, each under a random name without an extension. */
export class LocalFileStore extends SupportFileStore {
  constructor(readonly folder: string) {
    super();
  }

  override async put(data: Buffer): Promise<string> {
    const key = randomBytes(24).toString('hex');
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    // "wx": never writes over a file that exists.
    await writeFile(join(this.folder, key), data, { flag: 'wx', mode: 0o600 });
    return key;
  }

  override async open(key: string): Promise<StoredFile | null> {
    // Only names this store made, so a stored value can never point outside the folder.
    if (!KEY.test(key)) return null;
    let file;
    try {
      file = await open(join(this.folder, key), 'r');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const { size } = await file.stat();
      // The stream closes the file when it ends or is destroyed.
      return { stream: file.createReadStream(), size };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  override async remove(key: string): Promise<void> {
    if (!KEY.test(key)) return;
    await rm(join(this.folder, key), { force: true });
  }
}

/**
 * Private Supabase Storage bucket store. Uploads and access checks always pass through NestJS
 * using the server-only secret key; browsers receive either streamed bytes or 60s signed URLs.
 */
export class SupabaseFileStore extends SupportFileStore {
  constructor(
    private readonly supabase: Pick<SupabaseAdminService, 'storage'>,
    readonly bucket: string,
  ) {
    super();
  }

  override async put(data: Buffer, mimeType: string): Promise<string> {
    const key = randomBytes(24).toString('hex');
    const { error } = await this.supabase.storage
      .from(this.bucket)
      .upload(key, data, {
        contentType: mimeType,
        cacheControl: '0',
        upsert: false,
      });
    if (error) {
      throw new Error(`Support attachment upload failed: ${error.message}`);
    }
    return key;
  }

  override async open(key: string): Promise<StoredFile | null> {
    if (!KEY.test(key)) return null;
    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .download(key);
    if (error) {
      if (isNotFoundStorageError(error)) return null;
      throw new Error(`Support attachment download failed: ${error.message}`);
    }
    if (!data) return null;
    const bytes = Buffer.from(await data.arrayBuffer());
    return { stream: Readable.from(bytes), size: bytes.length };
  }

  override async remove(key: string): Promise<void> {
    if (!KEY.test(key)) return;
    const { error } = await this.supabase.storage
      .from(this.bucket)
      .remove([key]);
    if (error && !isNotFoundStorageError(error)) {
      throw new Error(`Support attachment delete failed: ${error.message}`);
    }
  }

  override async signUrl(
    key: string,
    options: { expiresInSeconds: number; downloadFileName?: string },
  ): Promise<SignedFileUrl | null> {
    if (!KEY.test(key)) return null;
    const { data, error } = await this.supabase.storage
      .from(this.bucket)
      .createSignedUrl(
        key,
        options.expiresInSeconds,
        options.downloadFileName
          ? { download: options.downloadFileName }
          : undefined,
      );
    if (error) {
      if (isNotFoundStorageError(error)) return null;
      throw new Error(`Support attachment signing failed: ${error.message}`);
    }
    if (!data?.signedUrl) return null;
    return {
      url: data.signedUrl,
      expiresInSeconds: options.expiresInSeconds,
    };
  }
}
