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
import { LocalFileStore } from './support.file-store.js';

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

  it('saves under a random name, readable by the server only', async () => {
    const first = await store.put(Buffer.from('one'));
    const second = await store.put(Buffer.from('one'));

    expect(first).toMatch(/^[0-9a-f]{48}$/);
    expect(second).not.toBe(first);
    expect((await readdir(store.folder)).sort()).toEqual(
      [first, second].sort(),
    );
    const mode = async (path: string) => (await stat(path)).mode & 0o777;
    expect(await mode(join(store.folder, first))).toBe(0o600);
    expect(await mode(store.folder)).toBe(0o700);
    expect(await readFile(join(store.folder, first), 'utf8')).toBe('one');
  });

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
