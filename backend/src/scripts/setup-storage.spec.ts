import { ensureStorageBuckets, requiredBuckets } from './setup-storage.js';

describe('ensureStorageBuckets', () => {
  it.each(['catalogue-media', 'support-attachments'])(
    'stops before any writes if %s has unexpected visibility',
    async (mismatch) => {
      const storage = {
        getBucket: vi.fn(async (id: string) => ({
          data: { public: (id === 'catalogue-media') !== (id === mismatch) },
          error: null,
        })),
        createBucket: vi.fn(),
        updateBucket: vi.fn(),
      };
      await expect(
        ensureStorageBuckets(
          storage,
          requiredBuckets('catalogue-media', 'support-attachments'),
        ),
      ).rejects.toThrow(/Refusing to change visibility/);
      expect(storage.createBucket).not.toHaveBeenCalled();
      expect(storage.updateBucket).not.toHaveBeenCalled();
    },
  );

  it('creates missing buckets and updates existing ones with exact size/MIME limits', async () => {
    const getBucket = vi
      .fn()
      .mockResolvedValueOnce({
        data: null,
        error: { status: 404, message: 'Bucket not found' },
      })
      .mockResolvedValueOnce({
        data: { id: 'support-attachments', public: false },
        error: null,
      });
    const createBucket = vi.fn().mockResolvedValue({ data: {}, error: null });
    const updateBucket = vi.fn().mockResolvedValue({ data: {}, error: null });

    const results = await ensureStorageBuckets(
      { getBucket, createBucket, updateBucket },
      requiredBuckets('catalogue-media', 'support-attachments'),
    );

    expect(results).toEqual([
      { id: 'catalogue-media', action: 'created' },
      { id: 'support-attachments', action: 'updated' },
    ]);
    expect(createBucket).toHaveBeenCalledWith('catalogue-media', {
      public: true,
      fileSizeLimit: 5 * 1024 * 1024,
      allowedMimeTypes: ['image/webp'],
    });
    expect(updateBucket).toHaveBeenCalledWith('support-attachments', {
      public: false,
      fileSizeLimit: 25 * 1024 * 1024,
      allowedMimeTypes: [
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'video/mp4',
        'video/webm',
      ],
    });
  });
});
