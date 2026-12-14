/**
 * SCRUM-48. Small files for the tests: only their first bytes matter to the API, so each is a
 * real header followed by filler.
 */
const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === 'string'
        ? Buffer.from(part, 'latin1')
        : Buffer.from(part),
    ),
  );

export const jpeg = () => bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF photo');
export const png = () =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'png pixels');
export const webp = () => bytes('RIFF', [0x24, 0, 0, 0], 'WEBPVP8 ');
export const pdf = () => bytes('%PDF-1.7\n%receipt\n');
export const mp4 = (brand = 'isom') =>
  bytes([0, 0, 0, 0x20], 'ftyp', brand, [0, 0, 2, 0], 'isomiso2mp41');
/** An EBML header: its size, EBMLVersion 1, then the DocType. */
export const webm = (docType = 'webm') => {
  const body = bytes(
    [0x42, 0x86, 0x81, 0x01],
    [0x42, 0x82, 0x80 | docType.length],
    docType,
  );
  return bytes(
    [0x1a, 0x45, 0xdf, 0xa3, 0x80 | body.length],
    [...body],
    [0x18, 0x53, 0x80, 0x67],
  );
};

/** `data` made `size` bytes long, with the same first bytes. */
export function sized(data: Buffer, size: number): Buffer {
  const file = Buffer.alloc(size);
  data.copy(file);
  return file;
}
