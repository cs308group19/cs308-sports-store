import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  checkCatalogueImage,
  MAX_CATALOGUE_IMAGE_BYTES,
} from './file-validation.js';

const jpeg = (size = 16) => {
  const buf = Buffer.alloc(size);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(buf);
  return buf;
};
const png = (size = 16) => {
  const buf = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf);
  return buf;
};
const webp = (size = 16) => {
  const buf = Buffer.alloc(size);
  Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1').copy(buf);
  return buf;
};

describe('checkCatalogueImage', () => {
  it.each([
    ['shoe.jpg', 'image/jpeg', jpeg(), 'image/jpeg'],
    ['shoe.jpeg', 'image/jpg', jpeg(), 'image/jpeg'],
    ['shoe.png', 'image/png', png(), 'image/png'],
    ['shoe.webp', 'image/webp', webp(), 'image/webp'],
    ['shoe.webp', 'application/octet-stream', webp(), 'image/webp'],
  ])('accepts valid %s', (originalname, mimetype, buffer, expectedMime) => {
    const checked = checkCatalogueImage({ originalname, mimetype, buffer });
    expect(checked).toMatchObject({
      fileName: originalname,
      mimeType: expectedMime,
      category: 'image',
    });
  });

  it('accepts an image right at the 5 MB ceiling and rejects one byte larger', () => {
    const ok = checkCatalogueImage({
      originalname: 'exact.jpg',
      mimetype: 'image/jpeg',
      buffer: jpeg(MAX_CATALOGUE_IMAGE_BYTES),
    });
    expect(ok.data.length).toBe(MAX_CATALOGUE_IMAGE_BYTES);

    expect(() =>
      checkCatalogueImage({
        originalname: 'big.jpg',
        mimetype: 'image/jpeg',
        buffer: jpeg(MAX_CATALOGUE_IMAGE_BYTES + 1),
      }),
    ).toThrow(PayloadTooLargeException);
  });

  it.each([
    ['missing file', undefined],
    ['empty file', { originalname: 'empty.png', mimetype: 'image/png', buffer: Buffer.alloc(0) }],
    ['SVG file', { originalname: 'logo.svg', mimetype: 'image/svg+xml', buffer: Buffer.from('<svg></svg>') }],
    ['HTML renamed to .jpg', { originalname: 'shoe.jpg', mimetype: 'image/jpeg', buffer: Buffer.from('<html><script>') }],
    ['PDF renamed to .png', { originalname: 'doc.png', mimetype: 'image/png', buffer: Buffer.from('%PDF-1.7') }],
    ['PNG renamed to .jpg', { originalname: 'shoe.jpg', mimetype: 'image/jpeg', buffer: png() }],
    ['JPEG declared as image/png', { originalname: 'shoe.jpg', mimetype: 'image/png', buffer: jpeg() }],
  ])('rejects %s with 400', (_label, part) => {
    expect(() => checkCatalogueImage(part)).toThrow(BadRequestException);
  });
});
