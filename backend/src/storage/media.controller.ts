import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  StreamableFile,
} from '@nestjs/common';
import { Public } from '../auth/decorators.js';
import { isValidMediaKey, MediaObjectStore } from './media-object-store.js';

/**
 * Serves processed catalogue photos when STORAGE_DRIVER=local. Under STORAGE_DRIVER=supabase,
 * public product/category URLs point straight to Supabase Storage CDN and this route answers 404.
 */
@Public()
@Controller('media')
export class MediaController {
  constructor(
    @Inject(MediaObjectStore) private readonly store: MediaObjectStore,
  ) {}

  @Get(':scope/:entityId/:fileName')
  @Header('Content-Type', 'image/webp')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @Header('X-Content-Type-Options', 'nosniff')
  async serve(
    @Param('scope') scope: string,
    @Param('entityId') entityId: string,
    @Param('fileName') fileName: string,
  ): Promise<StreamableFile> {
    if (!this.store.open) throw new NotFoundException('Media not found.');
    const key = `${scope}/${entityId}/${fileName}`;
    if (!isValidMediaKey(key)) throw new NotFoundException('Media not found.');
    const file = await this.store.open(key);
    if (!file) throw new NotFoundException('Media not found.');
    return new StreamableFile(file.stream, { length: file.size });
  }
}
