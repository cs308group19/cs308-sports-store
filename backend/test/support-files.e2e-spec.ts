import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { createSupportApp, DAY, MINUTE } from './helpers/support-app.js';
import {
  jpeg,
  mp4,
  pdf,
  png,
  sized,
  webm,
  webp,
} from './helpers/support-files.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change the hours.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;
type Who = { user?: string; token?: string };

interface Upload {
  name: string;
  data: Buffer;
  type?: string;
}

const MB = 1024 * 1024;
const photo = { name: 'photo.jpg', data: jpeg(), type: 'image/jpeg' };
const receipt = { name: 'receipt.pdf', data: pdf(), type: 'application/pdf' };
const TOO_MANY = 'You can attach at most 3 files to a message.';

/**
 * SCRUM-48. Attached files through the real guards, multipart parser, pipes and routing, with
 * the files on a real disk and the rows in an in-memory database.
 */
describe('Support attachments (e2e)', () => {
  let t: App;
  const jamie = { user: 'customer-a' };
  const sam = { user: 'agent-sam' };

  beforeEach(async () => {
    t = await createSupportApp();
  });

  afterEach(async () => {
    await t.close();
  });

  /** A message with files, as a browser sends it. */
  async function upload(
    path: string,
    who: Who,
    files: Upload[],
    message: string | null = 'See the file',
    field = 'files',
  ) {
    const req = request(t.app.getHttpServer()).post(`/api/${path}`);
    if (who.user) {
      req.set('Authorization', `Bearer ${await t.jwt.sign({ sub: who.user })}`);
    }
    if (who.token) req.set('X-Support-Token', who.token);
    if (message !== null) req.field('message', message);
    for (const file of files) {
      req.attach(field, file.data, {
        filename: file.name,
        contentType: file.type ?? 'application/octet-stream',
      });
    }
    return req;
  }

  const send = (
    id: number,
    who: Who,
    files: Upload[],
    message?: string | null,
  ) => upload(`support/conversations/${id}/messages`, who, files, message);
  const reply = (id: number, who: Who, files: Upload[]) =>
    upload(`staff/support/conversations/${id}/messages`, who, files);

  /** The response body as bytes, whatever its type. */
  async function download(id: number | string, who: Who) {
    const req = request(t.app.getHttpServer()).get(
      `/api/support/attachments/${id}`,
    );
    if (who.user) {
      req.set('Authorization', `Bearer ${await t.jwt.sign({ sub: who.user })}`);
    }
    if (who.token) req.set('X-Support-Token', who.token);
    return req.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
  }

  const nothingSaved = (id: number, messages = 1) => {
    expect(t.db.messagesOf(id)).toHaveLength(messages);
    expect(t.db.attachmentsOf(id)).toEqual([]);
    expect(t.storedFiles()).toEqual([]);
  };

  describe('sending files', () => {
    it('lets a guest add a photo and a PDF to their request', async () => {
      const { id, token } = await t.guestRequest();
      t.clock.advance(MINUTE);

      const res = await send(id, { token }, [photo, receipt]);

      expect(res.status).toBe(201);
      expect(res.body.message.attachments).toEqual([
        {
          id: 1,
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          category: 'image',
          sizeBytes: jpeg().length,
        },
        {
          id: 2,
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          category: 'pdf',
          sizeBytes: pdf().length,
        },
      ]);
      expect(res.body.message.body).toBe('See the file');
      // Where the file is stays on the server.
      expect(JSON.stringify(res.body)).not.toContain('storagePath');
      const rows = t.db.attachmentsOf(id);
      expect(new Set(t.storedFiles())).toEqual(
        new Set(rows.map((row) => row.storagePath)),
      );
      expect(readFileSync(join(t.uploadsFolder, rows[1].storagePath))).toEqual(
        pdf(),
      );
      expect(rows[0].storagePath).toMatch(/^[0-9a-f]{48}$/);

      const view = await t.call('get', `support/conversations/${id}`, {
        token,
      });
      expect(view.body.messages.at(-1).attachments).toHaveLength(2);
      expect(view.body.messages[0].attachments).toEqual([]);
      expect(JSON.stringify(view.body)).not.toContain(rows[0].storagePath);
    });

    it('lets a customer and their agent send files, and shows both to both', async () => {
      const id = await t.customerRequest();
      await t.claim(id);

      const fromJamie = await send(id, jamie, [
        { name: 'swing.mp4', data: mp4(), type: 'video/mp4' },
        { name: 'swing.webm', data: webm(), type: 'video/webm' },
        { name: 'strings.webp', data: webp(), type: 'image/webp' },
      ]);
      const fromSam = await reply(id, sam, [
        { name: 'guide.png', data: png(), type: 'image/png' },
      ]);

      expect(fromJamie.status).toBe(201);
      expect(
        fromJamie.body.message.attachments.map((file: any) => file.category),
      ).toEqual(['video', 'video', 'image']);
      expect(fromSam.status).toBe(201);
      expect(fromSam.body.message.attachments).toMatchObject([
        { fileName: 'guide.png' },
      ]);
      const asAgent = await t.call(
        'get',
        `staff/support/conversations/${id}`,
        sam,
      );
      expect(
        asAgent.body.messages.flatMap((m: any) => m.attachments),
      ).toHaveLength(4);
      expect(t.storedFiles()).toHaveLength(4);
    });

    it('sends the files with the message on the live streams', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      const mine = await t.openStream(
        `support/conversations/${id}/stream?ticket=${await t.ticket(jamie, id)}`,
      );
      const desk = await t.openStream(
        `staff/support/stream?ticket=${await t.ticket(sam)}`,
      );
      await mine.next('status');
      await desk.next('queue');

      await send(id, jamie, [photo]);

      for (const stream of [mine, desk]) {
        const { message } = await stream.next('message');
        expect(message.attachments).toMatchObject([
          { fileName: 'photo.jpg', category: 'image' },
        ]);
      }
    });

    it('keeps a file name in any language, without folders', async () => {
      const { id, token } = await t.guestRequest();

      const res = await send(id, { token }, [
        { ...receipt, name: '../../Dekont şubat.pdf' },
      ]);

      expect(res.body.message.attachments[0].fileName).toBe('Dekont şubat.pdf');
    });

    it('still takes a message as JSON, and as multipart without files', async () => {
      const { id, token } = await t.guestRequest();
      const json = await t.call(
        'post',
        `support/conversations/${id}/messages`,
        { token },
        { message: 'plain' },
      );
      const form = await send(id, { token }, [], 'a form');

      expect(json.status).toBe(201);
      expect(json.body.message.attachments).toEqual([]);
      expect(form.status).toBe(201);
      expect(form.body.message).toMatchObject({
        body: 'a form',
        attachments: [],
      });
    });

    it('puts a solved request back in the queue, as a text reply does', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      await t.resolve(id);

      const res = await send(id, jamie, [photo]);

      expect(res.status).toBe(201);
      expect(res.body.conversation.status).toBe('waiting');
      expect(t.storedFiles()).toHaveLength(1);
    });
  });

  describe('what is refused', () => {
    it.each([
      [
        'a web page named like a photo',
        { name: 'photo.jpg', data: Buffer.from('<html><script></script>') },
        '"photo.jpg" can\'t be attached.',
      ],
      [
        'a program named like a PDF, with the browser calling it one',
        {
          name: 'invoice.pdf',
          data: Buffer.from('MZ\x90\x00\x03'),
          type: 'application/pdf',
        },
        '"invoice.pdf" can\'t be attached.',
      ],
      [
        'a PNG renamed to .pdf',
        { name: 'scan.pdf', data: png() },
        '"scan.pdf" is really a PNG image',
      ],
      [
        'a photo renamed to .exe',
        { name: 'photo.exe', data: jpeg() },
        '"photo.exe" is really a JPG image',
      ],
      [
        'a photo the browser calls a web page',
        { name: 'photo.jpg', data: jpeg(), type: 'text/html' },
        '"photo.jpg" is really a JPG image',
      ],
      [
        'a text file',
        { name: 'notes.txt', data: Buffer.from('hi'), type: 'text/plain' },
        '"notes.txt" can\'t be attached.',
      ],
      [
        'an empty file',
        { name: 'empty.png', data: Buffer.alloc(0) },
        '"empty.png" is empty.',
      ],
    ])('refuses %s', async (_name, file, said) => {
      const { id, token } = await t.guestRequest();

      const res = await send(id, { token }, [file]);

      expect(res.status).toBe(400);
      expect(res.body.message).toContain(said);
      nothingSaved(id);
    });

    it('refuses the whole message when one of its files is not allowed', async () => {
      const { id, token } = await t.guestRequest();

      const res = await send(id, { token }, [
        photo,
        { name: 'b.png', data: Buffer.from('nope') },
      ]);

      expect(res.status).toBe(400);
      nothingSaved(id);
    });

    it.each([
      ['an image', 'big.jpg', jpeg(), 10 * MB],
      ['a PDF', 'big.pdf', pdf(), 10 * MB],
      ['a video', 'big.mp4', mp4(), 25 * MB],
    ])(
      'takes %s up to its limit and not a byte more',
      async (_name, fileName, data, limit) => {
        const { id, token } = await t.guestRequest();

        const over = await send(id, { token }, [
          { name: fileName, data: sized(data, limit + 1) },
        ]);
        expect(over.status).toBe(413);
        expect(over.body.message).toContain(
          'Images and PDFs can be at most 10 MB each, videos 25 MB.',
        );
        nothingSaved(id);

        const exact = await send(id, { token }, [
          { name: fileName, data: sized(data, limit) },
        ]);
        expect(exact.status).toBe(201);
        expect(exact.body.message.attachments[0].sizeBytes).toBe(limit);
      },
    );

    it('allows three files and refuses a fourth', async () => {
      const { id, token } = await t.guestRequest();
      const four = [1, 2, 3, 4].map((n) => ({ ...photo, name: `${n}.jpg` }));

      const res = await send(id, { token }, four);

      expect(res.status).toBe(400);
      expect(res.body.message).toBe(TOO_MANY);
      nothingSaved(id);
      expect((await send(id, { token }, four.slice(0, 3))).status).toBe(201);
    });

    it('counts the files the same when the text comes after them', async () => {
      const { id, token } = await t.guestRequest();
      const req = request(t.app.getHttpServer())
        .post(`/api/support/conversations/${id}/messages`)
        .set('X-Support-Token', token);
      for (const n of [1, 2, 3, 4]) req.attach('files', jpeg(), `${n}.jpg`);
      const res = await req.field('message', 'four');

      expect(res.status).toBe(400);
      expect(res.body.message).toBe(TOO_MANY);
    });

    it('needs a message with the files', async () => {
      const { id, token } = await t.guestRequest();

      for (const message of [null, '   ', 'a'.repeat(2001)]) {
        const res = await send(id, { token }, [photo], message);
        expect(res.status).toBe(400);
      }
      nothingSaved(id);
    });

    it('refuses other fields', async () => {
      const { id, token } = await t.guestRequest();

      const wrongName = await upload(
        `support/conversations/${id}/messages`,
        { token },
        [photo],
        'x',
        'attachment',
      );
      const extra = await request(t.app.getHttpServer())
        .post(`/api/support/conversations/${id}/messages`)
        .set('X-Support-Token', token)
        .field('message', 'x')
        .field('senderType', 'agent');

      expect(wrongName.status).toBe(400);
      expect(wrongName.body.message).toContain('"files"');
      expect(extra.status).toBe(400);
      nothingSaved(id);
    });

    it('refuses a file part that is cut off', async () => {
      const { id, token } = await t.guestRequest();

      const res = await request(t.app.getHttpServer())
        .post(`/api/support/conversations/${id}/messages`)
        .set('X-Support-Token', token)
        .set('Content-Type', 'multipart/form-data; boundary=xyz')
        .send(
          '--xyz\r\nContent-Disposition: form-data; name="files"; filename="a.pdf"\r\n\r\n%PDF-',
        );

      expect(res.status).toBe(400);
      nothingSaved(id);
    });

    it('answers 404 to anyone else, without reading their files', async () => {
      const { id } = await t.guestRequest();
      const other = await t.guestRequest('another');
      const mine = await t.customerRequest();
      const put = vi.spyOn(t.store, 'put');
      // Too large and not allowed: a stranger learns neither.
      const files = [{ name: 'x.exe', data: sized(jpeg(), 26 * MB) }];

      for (const [target, who] of [
        [id, {}],
        [id, { token: other.token }],
        [id, jamie],
        [id, sam],
        [mine, { user: 'customer-b' }],
        [999, { token: other.token }],
      ] as const) {
        const res = await send(target, who, files);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Support request not found.');
      }
      expect(put).not.toHaveBeenCalled();
      nothingSaved(id);
    });

    it('answers a large upload it refuses before reading it', async () => {
      const id = await t.customerRequest();
      const big = [{ name: 'big.mp4', data: sized(mp4(), 25 * MB) }];

      // No session, the wrong role, and a request that is not this agent's.
      expect((await reply(id, {}, big)).status).toBe(401);
      expect((await reply(id, jamie, big)).status).toBe(403);
      expect((await reply(id, sam, big)).status).toBe(409);
      nothingSaved(id);
    });

    it('refuses files on a closed request', async () => {
      const id = await t.customerRequest();
      await t.call('post', `support/conversations/${id}/close`, jamie);

      const mine = await send(id, jamie, [photo]);
      const agents = await reply(id, sam, [photo]);

      expect(mine.status).toBe(409);
      expect(agents.status).toBe(409);
      nothingSaved(id);
    });

    it('refuses files on a request solved more than 7 days ago', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      await t.resolve(id);
      t.clock.advance(7 * DAY);

      expect((await send(id, jamie, [photo])).status).toBe(409);
      expect(t.storedFiles()).toEqual([]);
    });

    it('lets only the agent who has a request upload to it', async () => {
      const id = await t.customerRequest();

      expect((await reply(id, sam, [photo])).status).toBe(409);
      await t.claim(id);
      expect((await reply(id, { user: 'agent-kim' }, [photo])).status).toBe(
        409,
      );
      await t.resolve(id);
      expect((await reply(id, sam, [photo])).status).toBe(409);
      for (const user of ['customer-a', 'product', 'sales']) {
        expect((await reply(id, { user }, [photo])).status).toBe(403);
      }
      expect((await reply(id, {}, [photo])).status).toBe(401);
      nothingSaved(id);
    });

    it('counts uploads against the 20 messages a minute', async () => {
      const { id, token } = await t.guestRequest();
      for (let i = 0; i < 20; i++) {
        const res = await send(id, { token }, [photo]);
        expect(res.status).toBe(201);
      }
      const put = vi.spyOn(t.store, 'put');

      const res = await send(id, { token }, [photo]);

      expect(res.status).toBe(429);
      expect(put).not.toHaveBeenCalled();
      expect(t.storedFiles()).toHaveLength(20);
    });

    it('removes the files when the message cannot be saved', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      // Closed by the customer while the agent's upload is being stored.
      const put = t.store.put.bind(t.store);
      vi.spyOn(t.store, 'put').mockImplementation(async (data) => {
        const key = await put(data);
        t.db.conversation(id).status = 'closed';
        return key;
      });

      const res = await reply(id, sam, [photo, receipt]);

      expect(res.status).toBe(409);
      nothingSaved(id);
    });

    it('removes the first file when the second cannot be stored, and says no more than that', async () => {
      const { id, token } = await t.guestRequest();
      const put = t.store.put.bind(t.store);
      let calls = 0;
      vi.spyOn(t.store, 'put').mockImplementation(async (data) => {
        if (++calls === 2) {
          throw Object.assign(new Error('disk full at /srv/secret'), {
            code: 'ENOSPC',
          });
        }
        return put(data);
      });

      const res = await send(id, { token }, [photo, receipt]);

      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain('secret');
      nothingSaved(id);
    });
  });

  describe('GET /api/support/attachments/:id', () => {
    /** A guest request and a customer request, each with one file. */
    async function twoFiles() {
      const guest = await t.guestRequest();
      await send(guest.id, { token: guest.token }, [photo]);
      const customer = await t.customerRequest();
      await send(customer, jamie, [receipt]);
      return { guest, customer, guestFile: 1, customerFile: 2 };
    }

    it('gives the owner the file as a download with its stored type', async () => {
      const { customerFile } = await twoFiles();

      const res = await download(customerFile, jamie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual(pdf());
      expect(res.headers).toMatchObject({
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename=receipt.pdf',
        'content-length': String(pdf().length),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      });
    });

    it('writes a name in any language into the header safely', async () => {
      const { id, token } = await t.guestRequest();
      await send(id, { token }, [{ ...photo, name: 'raket "kırık".jpg' }]);

      const res = await download(1, { token });

      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''raket%20%22k%C4%B1r%C4%B1k%22\.jpg$/,
      );
    });

    it('is open to the guest with the right token and to every agent', async () => {
      const { guest, guestFile, customerFile } = await twoFiles();

      for (const [file, who] of [
        [guestFile, { token: guest.token }],
        [guestFile, { token: `wrong,${guest.token}` }],
        [guestFile, sam],
        [guestFile, { user: 'agent-kim' }],
        [customerFile, jamie],
        [customerFile, sam],
      ] as const) {
        const res = await download(file, who);
        expect(res.status).toBe(200);
      }
    });

    it('answers everyone else exactly as for a file that does not exist', async () => {
      const { guest, guestFile, customerFile } = await twoFiles();
      const other = await t.guestRequest('another');
      const missing = await download(999, sam);
      expect(missing.status).toBe(404);

      for (const [file, who] of [
        // Another customer, and the owner of another request.
        [customerFile, { user: 'customer-b' }],
        [guestFile, jamie],
        // Guests: no token, a wrong one, another request's, a customer's file.
        [guestFile, {}],
        [guestFile, { token: 'x'.repeat(43) }],
        [guestFile, { token: other.token }],
        [customerFile, { token: guest.token }],
        [customerFile, {}],
        // Staff who are not support agents.
        [guestFile, { user: 'product' }],
        [customerFile, { user: 'sales' }],
        // A session that is not valid counts as none.
        [customerFile, { user: 'nobody' }],
        [999, jamie],
      ] as const) {
        const res = await download(file, who);
        expect(res.status).toBe(404);
        expect(JSON.parse(res.body.toString())).toEqual(
          JSON.parse(missing.body.toString()),
        );
      }
    });

    it('serves a chat full of pictures, up to 300 a minute', async () => {
      const { customerFile } = await twoFiles();

      for (let i = 0; i < 300; i++) {
        expect((await download(customerFile, jamie)).status).toBe(200);
      }

      expect((await download(customerFile, jamie)).status).toBe(429);
    });

    it('keeps the files of a closed request readable', async () => {
      const { customer, customerFile } = await twoFiles();
      await t.call('post', `support/conversations/${customer}/close`, jamie);

      expect((await download(customerFile, jamie)).status).toBe(200);
    });

    it('follows the request to an account: the guest token stops working', async () => {
      const guest = await t.guestRequest('mine', {
        email: 'customer-a@example.com',
      });
      await send(guest.id, { token: guest.token }, [photo]);
      await t.call('post', 'me/support/link', {
        user: 'customer-a',
        token: guest.token,
      });

      expect((await download(1, { token: guest.token })).status).toBe(404);
      expect((await download(1, jamie)).status).toBe(200);
    });

    it('is closed to an agent who lost the role', async () => {
      const { guestFile } = await twoFiles();
      t.db.data.profiles.find((row) => row.id === 'agent-sam')!.role =
        'customer';

      expect((await download(guestFile, sam)).status).toBe(404);
    });

    it('answers 404 when the file is gone from the store', async () => {
      const { customer, customerFile } = await twoFiles();
      await t.store.remove(t.db.attachmentsOf(customer)[0].storagePath);

      const res = await download(customerFile, jamie);

      expect(res.status).toBe(404);
    });

    it.each(['0', 'abc', '1.5', '99999999999999999999'])(
      'refuses the id %s',
      async (id) => {
        expect((await download(id, sam)).status).toBe(400);
      },
    );
  });

  describe('POST /api/support/attachments/:id/url', () => {
    async function twoFiles() {
      const guest = await t.guestRequest();
      await send(guest.id, { token: guest.token }, [photo]);
      const customer = await t.customerRequest();
      await send(customer, jamie, [receipt]);
      return { guest, customer, guestPhoto: 1, customerPdf: 2 };
    }

    it('returns { url: null } on local disk so the browser falls back to GET /attachments/:id', async () => {
      const { guest, guestPhoto } = await twoFiles();

      const res = await t.call(
        'post',
        `support/attachments/${guestPhoto}/url`,
        { token: guest.token },
        { disposition: 'inline' },
      );

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({ url: null, expiresInSeconds: null });
    });

    it('returns a 60s signed URL when the store supports signing and forces attachment for non-images', async () => {
      const { guest, guestPhoto, customerPdf } = await twoFiles();
      const signUrl = vi
        .fn()
        .mockResolvedValueOnce({
          url: 'https://test-project.supabase.co/storage/v1/object/sign/photo',
          expiresInSeconds: 60,
        })
        .mockResolvedValueOnce({
          url: 'https://test-project.supabase.co/storage/v1/object/sign/receipt',
          expiresInSeconds: 60,
        });
      (t.store as { signUrl?: typeof signUrl }).signUrl = signUrl;

      const inlineImage = await t.call(
        'post',
        `support/attachments/${guestPhoto}/url`,
        { token: guest.token },
        { disposition: 'inline' },
      );
      const inlinePdf = await t.call(
        'post',
        `support/attachments/${customerPdf}/url`,
        jamie,
        { disposition: 'inline' },
      );

      expect(inlineImage.status).toBe(200);
      expect(inlineImage.body).toEqual({
        url: 'https://test-project.supabase.co/storage/v1/object/sign/photo',
        expiresInSeconds: 60,
      });
      expect(signUrl).toHaveBeenNthCalledWith(1, expect.any(String), {
        expiresInSeconds: 60,
      });
      expect(inlinePdf.status).toBe(200);
      expect(signUrl).toHaveBeenNthCalledWith(2, expect.any(String), {
        expiresInSeconds: 60,
        downloadFileName: 'receipt.pdf',
      });
    });

    it('answers 404 to unauthorized callers and when the signed object is missing', async () => {
      const { customerPdf } = await twoFiles();

      const unauthorized = await t.call(
        'post',
        `support/attachments/${customerPdf}/url`,
        { user: 'customer-b' },
        {},
      );
      expect(unauthorized.status).toBe(404);

      (t.store as { signUrl?: () => Promise<null> }).signUrl = vi
        .fn()
        .mockResolvedValue(null);
      const missingObject = await t.call(
        'post',
        `support/attachments/${customerPdf}/url`,
        sam,
        {},
      );
      expect(missingObject.status).toBe(404);
    });
  });
});
