import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import {
  LocalFileStore,
  SupabaseFileStore,
} from './support.file-store.js';

describe('the local file store (SCRUM-48)', () => {
  let root: string;
  let store: LocalFileStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'rally-store-'));
    store = new LocalFileStore(join(root, 'uploads'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('saves the contents under a random name', async () => {
    const first = await store.put(Buffer.from('one'));
    const second = await store.put(Buffer.from('one'));

    expect(first).toMatch(/^[0-9a-f]{48}$/);
    expect(second).not.toBe(first);
    expect((await readdir(store.folder)).sort()).toEqual(
      [first, second].sort(),
    );
    expect(await readFile(join(store.folder, first), 'utf8')).toBe('one');
  });

  it.skipIf(process.platform === 'win32')(
    'restricts local files and the upload directory to the owner on POSIX',
    async () => {
      const key = await store.put(Buffer.from('one'));
      const mode = async (path: string) => (await stat(path)).mode & 0o777;

      expect(await mode(join(store.folder, key))).toBe(0o600);
      expect(await mode(store.folder)).toBe(0o700);
    },
  );

  it('opens a file with its size', async () => {
    const key = await store.put(Buffer.from('the bytes'));

    const file = await store.open(key);

    expect(file?.size).toBe(9);
    expect((await buffer(file!.stream)).toString()).toBe('the bytes');
  });

  it('has nothing for a name it does not know', async () => {
    await store.put(Buffer.from('x'));

    expect(await store.open('a'.repeat(48))).toBeNull();
  });

  it.each([
    '../secret',
    '..',
    '/etc/passwd',
    `${'a'.repeat(48)}/../../secret`,
    'A'.repeat(48),
    '',
  ])('never reaches outside its folder with %j', async (key) => {
    await store.put(Buffer.from('x'));
    await writeFile(join(root, 'secret'), 'keep me');

    expect(await store.open(key)).toBeNull();
    await store.remove(key);

    expect(await readFile(join(root, 'secret'), 'utf8')).toBe('keep me');
  });

  it('removes a file, and does not mind one that is gone', async () => {
    const key = await store.put(Buffer.from('x'));

    await store.remove(key);
    await store.remove(key);

    expect(await readdir(store.folder)).toEqual([]);
  });
});

describe('the Supabase private bucket file store', () => {
  const upload = vi.fn();
  const download = vi.fn();
  const remove = vi.fn();
  const createSignedUrl = vi.fn();
  const from = vi.fn(() => ({ upload, download, remove, createSignedUrl }));
  const store = new SupabaseFileStore(
    { storage: { from } } as never,
    'support-attachments',
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uploads under a random 48-hex key with cacheControl 0 and no upsert', async () => {
    upload.mockResolvedValue({ data: { path: 'ignored' }, error: null });

    const key = await store.put(Buffer.from('hello'), 'image/webp');

    expect(key).toMatch(/^[0-9a-f]{48}$/);
    expect(from).toHaveBeenCalledWith('support-attachments');
    expect(upload).toHaveBeenCalledWith(key, Buffer.from('hello'), {
      contentType: 'image/webp',
      cacheControl: '0',
      upsert: false,
    });
  });

  it('opens an existing object as a stream with exact byte length', async () => {
    const key = 'a'.repeat(48);
    download.mockResolvedValue({
      data: new Blob(['private bytes']),
      error: null,
    });

    const opened = await store.open(key);

    expect(opened?.size).toBe(13);
    expect((await buffer(opened!.stream)).toString()).toBe('private bytes');
  });

  it('returns null when an object is missing or the key is invalid', async () => {
    const key = 'b'.repeat(48);
    download.mockResolvedValue({
      data: null,
      error: { status: 404, code: 'NoSuchKey', message: 'Object not found' },
    });

    expect(await store.open(key)).toBeNull();
    expect(await store.open('../escape')).toBeNull();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('creates short-lived signed URLs for inline preview and forced attachment download', async () => {
    const key = 'c'.repeat(48);
    createSignedUrl
      .mockResolvedValueOnce({
        data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/inline' },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { signedUrl: 'https://proj.supabase.co/storage/v1/object/sign/download' },
        error: null,
      });

    const inline = await store.signUrl(key, { expiresInSeconds: 60 });
    const attachment = await store.signUrl(key, {
      expiresInSeconds: 60,
      downloadFileName: 'receipt.pdf',
    });

    expect(inline).toEqual({
      url: 'https://proj.supabase.co/storage/v1/object/sign/inline',
      expiresInSeconds: 60,
    });
    expect(attachment).toEqual({
      url: 'https://proj.supabase.co/storage/v1/object/sign/download',
      expiresInSeconds: 60,
    });
    expect(createSignedUrl).toHaveBeenNthCalledWith(1, key, 60, undefined);
    expect(createSignedUrl).toHaveBeenNthCalledWith(2, key, 60, {
      download: 'receipt.pdf',
    });
  });

  it('ignores missing keys on remove and refuses invalid keys', async () => {
    const key = 'd'.repeat(48);
    remove.mockResolvedValue({
      data: null,
      error: { status: 404, code: 'NoSuchKey', message: 'Not found' },
    });

    await store.remove(key);
    await store.remove('../bad');

    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith([key]);
  });
});
