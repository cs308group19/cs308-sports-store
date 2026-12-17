import { Inject, Injectable, Logger } from '@nestjs/common';
import { describeFailure } from './support.error.filter.js';
import { SupportFileStore } from './support.file-store.js';
import type { CheckedFile } from './support.files.js';

/** The columns of one `support_attachments` row, apart from its message. */
export interface AttachmentRow {
  fileName: string;
  mimeType: string;
  mediaCategory: string;
  sizeBytes: bigint;
  storagePath: string;
}

/** SCRUM-48. Keeps the files of a message and its rows together. */
@Injectable()
export class SupportAttachments {
  private readonly logger = new Logger('Support');

  constructor(
    @Inject(SupportFileStore) private readonly store: SupportFileStore,
  ) {}

  /**
   * Stores the files, then runs `save` with the rows to write along with the message. When
   * storing or saving fails, the files are removed again, so none is left without a row.
   */
  async keepWith<T>(
    files: CheckedFile[],
    save: (rows: AttachmentRow[]) => Promise<T>,
  ): Promise<T> {
    const rows: AttachmentRow[] = [];
    try {
      for (const file of files) {
        rows.push({
          fileName: file.fileName,
          mimeType: file.mimeType,
          mediaCategory: file.category,
          sizeBytes: BigInt(file.data.length),
          storagePath: await this.store.put(file.data, file.mimeType),
        });
      }
      return await save(rows);
    } catch (error) {
      await this.discard(rows);
      throw error;
    }
  }

  open(storagePath: string) {
    return this.store.open(storagePath);
  }

  supportsSignedUrls(): boolean {
    return typeof this.store.signUrl === 'function';
  }

  async signUrl(
    storagePath: string,
    options: { expiresInSeconds: number; downloadFileName?: string },
  ) {
    if (!this.store.signUrl) return null;
    return this.store.signUrl(storagePath, options);
  }

  private async discard(rows: AttachmentRow[]) {
    for (const { storagePath } of rows) {
      try {
        await this.store.remove(storagePath);
      } catch (error) {
        this.logger.warn(
          `An unused support file could not be removed: ${describeFailure(error)}`,
        );
      }
    }
  }
}
