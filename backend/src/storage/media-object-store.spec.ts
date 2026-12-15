import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import {
  DEFAULT_MEDIA_CACHE_SECONDS,
  isValidMediaKey,
  LocalMediaObjectStore,
  SupabaseMediaObjectStore,
} from './media-object-store.js';

const KEY = `products/7/${'a'.repeat(32)}-card.webp`;

describe('isValidMediaKey', () => {
  it('accepts generated product and category variant keys', () => {
    expect(isValidMediaKey(KEY)).toBe(true);
    expect(isValidMediaKey(`categories/3/${'0f'.repeat(16)}-full.webp`)).toBe(
      true,
    );
  });

  it.each([
    '../secret.webp',
    `products/7/${'a'.repeat(32)}-card.png`,
    `products/7/${'A'.repeat(32)}-card.webp`,
    `users/7/${'a'.repeat(32)}-card.webp`,
    `products/7/${'a'.repeat(32)}-other.webp`,
    '',
  ])('rejects invalid key %j', (bad) => {
    expect(isValidMediaKey(bad)).toBe(false);
  });
});

describe('LocalMediaObjectStore', () => {
  let root: string;
  let store: LocalMediaObjectStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'rally-media-'));
    store = new LocalMediaObjectStore(join(root, 'catalogue'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('stores, serves, maps public URL and removes media safely', async () => {
    await store.put(KEY, Buffer.from('webp-bytes'));
    expect(store.publicUrl(KEY)).toBe(`/api/media/${KEY}`);

    const opened = await store.open(KEY);
    expect(opened?.size).toBe(10);
    expect((await buffer(opened!.stream)).toString()).toBe('webp-bytes');
    expect(await readFile(join(store.folder, KEY), 'utf8')).toBe('webp-bytes');

    await store.removeMany([KEY, '../outside']);
    expect(await store.open(KEY)).toBeNull();
  });

  it('refuses invalid keys on put and open', async () => {
    await expect(
      store.put('../escape.webp', Buffer.from('x')),
    ).rejects.toThrow(/invalid media key/);
    expect(await store.open('../escape.webp')).toBeNull();
  });
});

describe('SupabaseMediaObjectStore', () => {
  const upload = vi.fn();
  const remove = vi.fn();
  const getPublicUrl = vi.fn();
  const from = vi.fn(() => ({ upload, remove, getPublicUrl }));
  const store = new SupabaseMediaObjectStore(
    { storage: { from } } as never,
    'catalogue-media',
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads immutable WebP variants to the public bucket and resolves public URLs', async () => {
    upload.mockResolvedValue({ data: { path: KEY }, error: null });
    getPublicUrl.mockReturnValue({
      data: {
        publicUrl: `https://proj.supabase.co/storage/v1/object/public/catalogue-media/${KEY}`,
      },
    });

    await store.put(KEY, Buffer.from('bytes'), 'image/webp');

    expect(from).toHaveBeenCalledWith('catalogue-media');
    expect(upload).toHaveBeenCalledWith(KEY, Buffer.from('bytes'), {
      contentType: 'image/webp',
      cacheControl: String(DEFAULT_MEDIA_CACHE_SECONDS),
      upsert: false,
    });
    expect(store.publicUrl(KEY)).toBe(
      `https://proj.supabase.co/storage/v1/object/public/catalogue-media/${KEY}`,
    );
  });

  it('removes valid keys and ignores missing-object errors', async () => {
    remove.mockResolvedValue({
      data: null,
      error: { status: 404, code: 'NoSuchKey', message: 'Not found' },
    });

    await expect(
      store.removeMany([KEY, '../bad']),
    ).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith([KEY]);
  });

  it('throws when Supabase Storage upload fails', async () => {
    upload.mockResolvedValue({
      data: null,
      error: { message: 'Bucket not found' },
    });

    await expect(
      store.put(KEY, Buffer.from('bytes'), 'image/webp'),
    ).rejects.toThrow(/Bucket not found/);
  });
});
