import { randomBytes } from 'node:crypto';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

export interface StoredFile {
  stream: Readable;
  size: number;
}

/**
 * SCRUM-48. Where attached files are kept. Only the routes of the API reach them. Another store,
 * such as Supabase Storage, implements these three methods.
 */
export abstract class SupportFileStore {
  /** Saves a new file and returns the key it is found under. */
  abstract put(data: Buffer, mimeType: string): Promise<string>;
  /** The file, or null when the store does not have it. */
  abstract open(key: string): Promise<StoredFile | null>;
  /** Removes a file. One that is not there is not an error. */
  abstract remove(key: string): Promise<void>;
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
