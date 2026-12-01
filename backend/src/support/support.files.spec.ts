import {
  jpeg,
  mp4,
  pdf,
  png,
  sized,
  webm,
  webp,
} from '../../test/helpers/support-files.js';
import {
  checkFiles,
  cleanFileName,
  detectFileType,
  MAX_FILE_BYTES,
  MAX_FILE_NAME_LENGTH,
  MAX_VIDEO_BYTES,
  type UploadedPart,
} from './support.files.js';

const part = (
  originalname: string,
  buffer: Buffer,
  mimetype = 'application/octet-stream',
): UploadedPart => ({ originalname, buffer, mimetype });

const text = (value: string) => Buffer.from(value, 'latin1');

describe('what a file is (SCRUM-48)', () => {
  it.each([
    ['image/jpeg', jpeg()],
    ['image/png', png()],
    ['image/webp', webp()],
    ['application/pdf', pdf()],
    ['video/mp4', mp4()],
    ['video/mp4', mp4('mp42')],
    ['video/webm', webm()],
  ])('reads %s from the first bytes', (mimeType, data) => {
    expect(detectFileType(data)?.mimeType).toBe(mimeType);
  });

  it.each([
    ['nothing', Buffer.alloc(0)],
    ['plain text', text('hello')],
    ['a web page', text('<!doctype html><script>alert(1)</script>')],
    ['an SVG', text('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a Windows program', text('MZ\x90\x00\x03\x00')],
    ['a zip file', text('PK\x03\x04')],
    ['a GIF', text('GIF89a\x01\x00')],
    ['a WAVE sound', text('RIFF\x24\x00\x00\x00WAVEfmt ')],
    ['an AVI video', text('RIFF\x24\x00\x00\x00AVI LIST')],
    ['a HEIC photo', mp4('heic')],
    ['an AVIF image', mp4('avif')],
    ['a QuickTime video', mp4('qt  ')],
    ['an M4A sound', mp4('M4A ')],
    ['a Matroska video', webm('matroska')],
    ['a cut-off EBML header', webm().subarray(0, 6)],
    ['a PDF header after other bytes', text(' %PDF-1.7')],
    ['a cut-off PNG header', png().subarray(0, 4)],
  ])('does not accept %s', (_name, data) => {
    expect(detectFileType(data)).toBeNull();
  });
});

describe('checking the files of a message', () => {
  it('keeps the name, and takes the type from the contents', () => {
    const data = jpeg();

    expect(checkFiles([part('Broken Racket.JPEG', data, 'image/jpg')])).toEqual(
      [
        {
          fileName: 'Broken Racket.JPEG',
          mimeType: 'image/jpeg',
          category: 'image',
          data,
        },
      ],
    );
  });

  it('accepts one of each category, and no files at all', () => {
    expect(
      checkFiles([
        part('a.png', png(), 'image/png'),
        part('b.pdf', pdf(), 'application/pdf'),
        part('c.webm', webm(), 'video/webm'),
      ]).map((file) => file.category),
    ).toEqual(['image', 'pdf', 'video']);
    expect(checkFiles([])).toEqual([]);
    expect(checkFiles(undefined)).toEqual([]);
  });

  it.each([
    ['a web page renamed to .jpg', 'photo.jpg', text('<html></html>'), ''],
    ['a program renamed to .pdf', 'invoice.pdf', text('MZ\x90\x00'), ''],
    ['a PNG renamed to .jpg', 'photo.jpg', png(), ''],
    ['a PDF renamed to .png', 'scan.png', pdf(), ''],
    ['a PNG renamed to .html', 'page.html', png(), ''],
    ['a PNG without an extension', 'photo', png(), ''],
    ['a PNG the browser calls HTML', 'photo.png', png(), 'text/html'],
    ['a PNG the browser calls a PDF', 'photo.png', png(), 'application/pdf'],
  ])('refuses %s', (_name, fileName, data, mimeType) => {
    expect(() => checkFiles([part(fileName, data, mimeType)])).toThrow(
      new RegExp(`"${fileName}"`),
    );
  });

  it('says what is allowed when the contents are something else', () => {
    expect(() => checkFiles([part('notes.txt', text('hi'))])).toThrow(
      '"notes.txt" can\'t be attached. Attach a JPG, PNG or WebP image, a PDF, or an MP4 or WebM video.',
    );
  });

  it('refuses an empty file', () => {
    expect(() => checkFiles([part('a.png', Buffer.alloc(0))])).toThrow(
      '"a.png" is empty.',
    );
  });

  it.each([
    ['a.png', png(), MAX_FILE_BYTES],
    ['a.jpg', jpeg(), MAX_FILE_BYTES],
    ['a.pdf', pdf(), MAX_FILE_BYTES],
    ['a.mp4', mp4(), MAX_VIDEO_BYTES],
    ['a.webm', webm(), MAX_VIDEO_BYTES],
  ])('limits the size of %s to the byte', (fileName, data, limit) => {
    expect(checkFiles([part(fileName, sized(data, limit))])).toHaveLength(1);
    expect(() => checkFiles([part(fileName, sized(data, limit + 1))])).toThrow(
      'is too large',
    );
  });

  it('allows three files and no more', () => {
    const three = [1, 2, 3].map((n) => part(`${n}.png`, png()));

    expect(checkFiles(three)).toHaveLength(3);
    expect(() => checkFiles([...three, part('4.png', png())])).toThrow(
      'You can attach at most 3 files to a message.',
    );
  });

  it('refuses all of them when one is not allowed', () => {
    expect(() =>
      checkFiles([part('a.png', png()), part('b.png', text('no'))]),
    ).toThrow('"b.png"');
  });
});

describe('file names', () => {
  it.each([
    ['photo.png', 'photo.png'],
    ['  my photo (2).png ', 'my photo (2).png'],
    ['/etc/passwd', 'passwd'],
    ['..\\..\\windows\\win.ini', 'win.ini'],
    ['line\r\nbreak\u0000.png', 'linebreak.png'],
    // A direction override would show "gnp.exe" as "exe.png".
    ['invoice‮gnp.exe', 'invoicegnp.exe'],
    ['dekont şubat.pdf', 'dekont şubat.pdf'],
    ['', 'file'],
    ['folder/', 'file'],
    ['\u0000\u0001', 'file'],
  ])('cleans %j', (raw, expected) => {
    expect(cleanFileName(raw)).toBe(expected);
  });

  it('shortens a long name by whole characters and keeps the extension', () => {
    const name = cleanFileName(`${'🎾'.repeat(200)}.webp`);

    expect(Array.from(name)).toHaveLength(MAX_FILE_NAME_LENGTH);
    expect(name.endsWith('🎾.webp')).toBe(true);
  });
});
