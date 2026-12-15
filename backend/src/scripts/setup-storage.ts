import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { Env } from '../config/env.js';
import { MAX_CATALOGUE_IMAGE_BYTES } from '../storage/file-validation.js';
import { isNotFoundStorageError } from '../storage/media-object-store.js';
import { SupabaseAdminService } from '../supabase/supabase-admin.service.js';

const SUPPORT_MAX_BYTES = 25 * 1024 * 1024;

export interface BucketConfig {
  id: string;
  public: boolean;
  fileSizeLimit: number;
  allowedMimeTypes: string[];
}

export interface StorageBucketManager {
  getBucket(
    id: string,
  ): Promise<{ data: { public: boolean } | null; error: unknown }>;
  createBucket(
    id: string,
    options: {
      public: boolean;
      fileSizeLimit: number;
      allowedMimeTypes: string[];
    },
  ): Promise<{ data: unknown; error: unknown }>;
  updateBucket(
    id: string,
    options: {
      public: boolean;
      fileSizeLimit: number;
      allowedMimeTypes: string[];
    },
  ): Promise<{ data: unknown; error: unknown }>;
}

export function requiredBuckets(
  catalogueBucket: string,
  supportBucket: string,
): BucketConfig[] {
  return [
    {
      id: catalogueBucket,
      public: true,
      fileSizeLimit: MAX_CATALOGUE_IMAGE_BYTES,
      allowedMimeTypes: ['image/webp'],
    },
    {
      id: supportBucket,
      public: false,
      fileSizeLimit: SUPPORT_MAX_BYTES,
      allowedMimeTypes: [
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'video/mp4',
        'video/webm',
      ],
    },
  ];
}

/**
 * Ensures both Supabase Storage buckets exist with the required visibility, size limits and
 * MIME allowlists. Browser uploads stay blocked because no client write policies are added on
 * storage.objects; all uploads go through NestJS using SupabaseAdminService.
 */
function storageErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof (error as { message: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message;
  }
  return 'unknown storage error';
}

export async function ensureStorageBuckets(
  storage: StorageBucketManager,
  buckets: readonly BucketConfig[],
): Promise<Array<{ id: string; action: 'created' | 'updated' }>> {
  const results: Array<{ id: string; action: 'created' | 'updated' }> = [];
  // Check both buckets before making any changes, including on a repeated setup.
  const present = new Set<string>();
  for (const bucket of buckets) {
    const existing = await storage.getBucket(bucket.id);
    if (existing.error && !isNotFoundStorageError(existing.error)) {
      throw new Error(
        `Could not inspect bucket "${bucket.id}": ${storageErrorMessage(existing.error)}`,
      );
    }
    if (existing.data) {
      if (existing.data.public !== bucket.public) {
        throw new Error(
          `Refusing to change visibility of bucket "${bucket.id}". Check the configured bucket names.`,
        );
      }
      present.add(bucket.id);
    }
  }

  for (const bucket of buckets) {
    const options = {
      public: bucket.public,
      fileSizeLimit: bucket.fileSizeLimit,
      allowedMimeTypes: bucket.allowedMimeTypes,
    };
    if (present.has(bucket.id)) {
      const updated = await storage.updateBucket(bucket.id, options);
      if (updated.error) {
        throw new Error(
          `Could not update bucket "${bucket.id}": ${storageErrorMessage(updated.error)}`,
        );
      }
      results.push({ id: bucket.id, action: 'updated' });
      continue;
    }
    const created = await storage.createBucket(bucket.id, options);
    if (created.error) {
      throw new Error(
        `Could not create bucket "${bucket.id}": ${storageErrorMessage(created.error)}`,
      );
    }
    results.push({ id: bucket.id, action: 'created' });
  }
  return results;
}

/**
 * Creates or updates the public catalogue-media bucket and private support-attachments bucket
 * in the configured Supabase project. Safe to run repeatedly.
 *
 *   npm run storage:setup
 */
async function main() {
  // Load the app here, not at the top: importing AppModule validates the environment,
  // which would make importing this file (for example in a test) need a backend/.env.
  const { AppModule } = await import('../app.module.js');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const supabase = app.get(SupabaseAdminService);
    const buckets = requiredBuckets(
      config.get('SUPABASE_CATALOGUE_BUCKET', { infer: true }),
      config.get('SUPABASE_SUPPORT_BUCKET', { infer: true }),
    );
    const results = await ensureStorageBuckets(supabase.storage, buckets);
    for (const item of results) {
      console.log(`bucket "${item.id}": ${item.action}`);
    }
  } finally {
    await app.close();
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isEntrypoint) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
