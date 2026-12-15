import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve } from 'node:path';
import type { Env } from '../config/env.js';
import { SupabaseAdminService } from '../supabase/supabase-admin.service.js';
import { ImageProcessorService } from './image-processor.service.js';
import { MediaController } from './media.controller.js';
import {
  LocalMediaObjectStore,
  MediaObjectStore,
  SupabaseMediaObjectStore,
} from './media-object-store.js';

@Global()
@Module({
  controllers: [MediaController],
  providers: [
    ImageProcessorService,
    {
      provide: MediaObjectStore,
      inject: [ConfigService, SupabaseAdminService],
      useFactory: (
        config: ConfigService<Env, true>,
        supabase: SupabaseAdminService,
      ) => {
        const driver = config.get('STORAGE_DRIVER', { infer: true });
        if (driver === 'supabase') {
          return new SupabaseMediaObjectStore(
            supabase,
            config.get('SUPABASE_CATALOGUE_BUCKET', { infer: true }),
          );
        }
        return new LocalMediaObjectStore(
          resolve(config.get('CATALOGUE_UPLOAD_DIR', { infer: true })),
        );
      },
    },
  ],
  exports: [MediaObjectStore, ImageProcessorService],
})
export class StorageModule {}
