import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { makeInvoiceRecord } from './helpers/invoice-fixture.js';
import { createTestJwt } from './helpers/jwt.js';
import { makeProfile } from './helpers/profile.js';
import { fakeConfig } from './helpers/test-env.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { UserRole } from '../src/auth/roles.js';
import { FieldEncryptionService } from '../src/common/crypto/field-encryption.service.js';
import { MAIL_TRANSPORT } from '../src/mail/mail.transport.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';

/**
 * SCRUM-25 and SCRUM-26. The invoice and its PDF through the real guards and routing. The tests
 * create the order, lines, payment and invoice themselves, the way checkout will save them.
 */
describe('Invoices (e2e)', () => {
  let app: INestApplication;
  let sign: Awaited<ReturnType<typeof createTestJwt>>['sign'];
  // The same key as the app under test, see vitest.config.e2e.ts.
  const encryption = new FieldEncryptionService(
    fakeConfig({
      FIELD_ENCRYPTION_KEY: process.env.FIELD_ENCRYPTION_KEY ?? '',
    }),
  );
  const OWNER = 'customer-1';
  const OTHER = 'customer-2';
  const SALES = 'sales-manager';
  const PRODUCT = 'product-manager';
  const SUPPORT = 'support-agent';
  const roles = new Map([
    [OWNER, UserRole.customer],
    [OTHER, UserRole.customer],
    [SALES, UserRole.sales_manager],
    [PRODUCT, UserRole.product_manager],
    [SUPPORT, UserRole.support_agent],
  ]);

  /** The invoice table: each invoice with the customer who owns it. */
  const invoices = [
    {
      userId: OWNER,
      // The way checkout saves it: the name and the address are encrypted.
      record: makeInvoiceRecord({
        billedToName: encryption.encrypt('Jamie Taylor'),
        billedToAddress: encryption.encrypt('123 Fast Lane, Istanbul'),
      }),
    },
    ...(
      [
        [8n, '2026-11-23T20:59:59.999Z'],
        [9n, '2026-11-23T21:00:00.000Z'],
        [10n, '2026-11-24T20:59:59.999Z'],
        [11n, '2026-11-24T21:00:00.000Z'],
      ] as const
    ).map(([id, issuedAt]) => ({
      userId: OTHER,
      record: makeInvoiceRecord({
        id,
        invoiceNumber: `INV-2026-${id.toString().padStart(6, '0')}`,
        issuedAt: new Date(issuedAt),
      }),
    })),
  ];

  const prisma = {
    $transaction: (operations: readonly Promise<unknown>[]) =>
      Promise.all(operations),
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn(
      (
        _query: TemplateStringsArray,
        startDate: string,
        _startZone: string,
        endDate: string,
      ) => {
        const start = new Date(`${startDate}T00:00:00+03:00`);
        const until = new Date(`${endDate}T00:00:00+03:00`);
        until.setUTCDate(until.getUTCDate() + 1);
        return Promise.resolve(
          invoices
            .map(({ record }) => record)
            .filter(({ issuedAt }) => issuedAt >= start && issuedAt < until)
            .sort((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime())
            .map((record) => ({
              id: record.id.toString(),
              invoiceNumber: record.invoiceNumber,
              issuedAt: record.issuedAt,
              orderNumber: record.order.orderNumber,
              customerName: record.billedToName,
              total: record.order.totalAmount,
              currency: record.order.payments[0]?.currency,
            })),
        );
      },
    ),
    profile: {
      findUnique: vi.fn(({ where }: { where: { id: string } }) => {
        const role = roles.get(where.id);
        return Promise.resolve(
          role
            ? makeProfile({
                id: where.id,
                email: `${where.id}@rally.store`,
                role,
              })
            : null,
        );
      }),
    },
    invoice: {
      findFirst: vi.fn(
        ({ where }: { where: { id: bigint; userId?: string } }) =>
          Promise.resolve(
            invoices.find(
              (row) =>
                row.record.id === where.id &&
                (where.userId === undefined || row.userId === where.userId),
            )?.record ?? null,
          ),
      ),
      findUnique: vi.fn(({ where }: { where: { id: bigint } }) =>
        Promise.resolve(
          invoices.find((row) => row.record.id === where.id)?.record ?? null,
        ),
      ),
      update: vi.fn(
        ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: { emailStatus?: string };
        }) => {
          const row = invoices.find(
            (invoice) => invoice.record.id === where.id,
          );
          if (row && data.emailStatus)
            row.record.emailStatus = data.emailStatus;
          return Promise.resolve({});
        },
      ),
    },
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  beforeAll(async () => {
    const jwt = await createTestJwt();
    sign = jwt.sign;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwt.jwks)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SupabaseAdminService)
      .useValue({ auth: {} })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue({ sendMail: vi.fn().mockResolvedValue({}) })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const server = () => request(app.getHttpServer());
  const as = async (sub: string) => `Bearer ${await sign({ sub })}`;

  /** Collects the response body as bytes, so the PDF is not decoded as text. */
  const binary = (
    res: request.Response,
    done: (error: Error | null, body: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };

  describe('GET /api/me/invoices/:id (SCRUM-25)', () => {
    it('returns the invoice to the customer who owns it', async () => {
      const res = await server()
        .get('/api/me/invoices/7')
        .set('Authorization', await as(OWNER));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: '7',
        invoiceNumber: 'INV-2026-000007',
        orderNumber: 'RLY-2026-000042',
        paid: true,
        subtotal: 259,
        discountTotal: 40,
        deliveryFee: 0,
        tax: 17.52,
        total: 236.52,
        currency: 'USD',
        billedTo: { name: 'Jamie Taylor', email: 'jamie@rally.store' },
        deliverTo: { address: '45 Harbour Road' },
        payment: { cardBrand: 'Visa', cardLast4: '4242' },
      });
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).toEqual({
        name: 'AeroStride Pro',
        model: 'AS-PRO-25',
        quantity: 2,
        unitListPrice: 100,
        discountRate: 20,
        unitPricePaid: 80,
        lineTotal: 160,
      });
    });

    it('asks the database for the invoice and its owner in one query', async () => {
      prisma.invoice.findFirst.mockClear();
      await server()
        .get('/api/me/invoices/7')
        .set('Authorization', await as(OWNER));

      expect(prisma.invoice.findFirst).toHaveBeenCalledTimes(1);
      expect(prisma.invoice.findFirst.mock.calls[0][0].where).toEqual({
        id: 7n,
        userId: OWNER,
      });
    });

    it('answers 404, not 403, when the invoice belongs to another customer', async () => {
      const other = await server()
        .get('/api/me/invoices/7')
        .set('Authorization', await as(OTHER));
      const missing = await server()
        .get('/api/me/invoices/999')
        .set('Authorization', await as(OTHER));

      expect(other.status).toBe(404);
      // The same answer as for an invoice that does not exist: nothing reveals that it exists.
      expect(other.body).toEqual(missing.body);
      expect(other.body).toEqual({
        statusCode: 404,
        message: 'Invoice not found.',
        error: 'Not Found',
      });
    });

    it('answers 404 for an invoice that does not exist', async () => {
      const res = await server()
        .get('/api/me/invoices/999')
        .set('Authorization', await as(OWNER));

      expect(res.status).toBe(404);
    });

    it('answers 400 for an id that is not a number', async () => {
      const res = await server()
        .get('/api/me/invoices/abc')
        .set('Authorization', await as(OWNER));

      expect(res.status).toBe(400);
    });

    it('answers 401 to a guest', async () => {
      const res = await server().get('/api/me/invoices/7');

      expect(res.status).toBe(401);
    });
  });
  describe('GET /api/me/invoices/:id/pdf (SCRUM-26)', () => {
    it('returns the PDF to the owner with the invoice number as its file name', async () => {
      const res = await server()
        .get('/api/me/invoices/7/pdf')
        .set('Authorization', await as(OWNER))
        .buffer(true)
        .parse(binary);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="INV-2026-000007.pdf"',
      );
      expect(res.headers['cache-control']).toBe('private, no-store');
      const body = res.body as Buffer;
      expect(body.subarray(0, 5).toString()).toBe('%PDF-');
      expect(body.length).toBeGreaterThan(1000);
      expect(Number(res.headers['content-length'])).toBe(body.length);
    });

    it('answers 404 to another customer, as for an invoice that does not exist', async () => {
      const other = await server()
        .get('/api/me/invoices/7/pdf')
        .set('Authorization', await as(OTHER));
      const missing = await server()
        .get('/api/me/invoices/999/pdf')
        .set('Authorization', await as(OWNER));

      expect(other.status).toBe(404);
      expect(other.headers['content-type']).toMatch(/json/);
      expect(missing.status).toBe(404);
    });

    it('answers 401 to a guest', async () => {
      const res = await server().get('/api/me/invoices/7/pdf');

      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/staff/invoices (SCRUM-41)', () => {
    const listPath = '/api/staff/invoices';
    const day = { startDate: '2026-11-24', endDate: '2026-11-24' };

    it('includes both edges of the Istanbul issue date across multiple customers', async () => {
      const response = await server()
        .get(listPath)
        .query(day)
        .set('Authorization', await as(SALES));

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('private, no-store');
      expect(response.body.map(({ id }: { id: string }) => id)).toEqual([
        '10',
        '7',
        '9',
      ]);
      expect(response.body[2]).toEqual({
        id: '9',
        invoiceNumber: 'INV-2026-000009',
        issuedAt: '2026-11-23T21:00:00.000Z',
        orderNumber: 'RLY-2026-000042',
        customerName: 'Jamie Taylor',
        total: 236.52,
        currency: 'USD',
      });
      expect(prisma.$queryRaw).toHaveBeenLastCalledWith(
        expect.any(Array),
        '2026-11-24',
        'Europe/Istanbul',
        '2026-11-24',
        'Europe/Istanbul',
      );
    });

    it('includes the entire end date of a multi-day range', async () => {
      const response = await server()
        .get(listPath)
        .query({ startDate: '2026-11-23', endDate: '2026-11-24' })
        .set('Authorization', await as(SALES));

      expect(response.status).toBe(200);
      expect(response.body.map(({ id }: { id: string }) => id)).toEqual([
        '10',
        '7',
        '9',
        '8',
      ]);
    });

    it('returns an empty list for a valid range without invoices', async () => {
      const response = await server()
        .get(listPath)
        .query({ startDate: '2026-11-26', endDate: '2026-11-26' })
        .set('Authorization', await as(SALES));

      expect(response.status).toBe(200);
      expect(response.body).toEqual([]);
    });

    it.each([
      { startDate: '2026-11-25', endDate: '2026-11-24' },
      { startDate: '2026-02-30', endDate: '2026-03-01' },
      { startDate: '2026-11-24T00:00:00Z', endDate: '2026-11-24' },
      { startDate: ['2026-11-23', '2026-11-24'], endDate: '2026-11-24' },
      { startDate: '2026-11-24' },
    ])(
      'rejects invalid dates without querying invoices (%o)',
      async (query) => {
        prisma.$queryRaw.mockClear();
        await server()
          .get(listPath)
          .query(query)
          .set('Authorization', await as(SALES))
          .expect(400);
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
      },
    );

    it.each([OWNER, SUPPORT])(
      'blocks %s from the list and the PDF',
      async (user) => {
        const authorization = await as(user);
        await server()
          .get(listPath)
          .query(day)
          .set('Authorization', authorization)
          .expect(403);
        await server()
          .get(`${listPath}/7/pdf`)
          .set('Authorization', authorization)
          .expect(403);
      },
    );

    it('blocks guests from the list and the PDF', async () => {
      await server().get(listPath).query(day).expect(401);
      await server().get(`${listPath}/7/pdf`).expect(401);
    });

    it.each([SALES, PRODUCT])(
      'lets %s retrieve the same PDF as the owner',
      async (user) => {
        const authorization = await as(user);
        await server()
          .get(listPath)
          .query(day)
          .set('Authorization', authorization)
          .expect(200);
        const response = await server()
          .get(`${listPath}/7/pdf`)
          .set('Authorization', authorization)
          .buffer(true)
          .parse(binary);

        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toBe('application/pdf');
        expect(response.headers['content-disposition']).toBe(
          'attachment; filename="INV-2026-000007.pdf"',
        );
        expect(response.headers['cache-control']).toBe('private, no-store');
        expect((response.body as Buffer).subarray(0, 5).toString()).toBe(
          '%PDF-',
        );
      },
    );

    it('returns 404 for a missing invoice and 400 for an invalid invoice id', async () => {
      const authorization = await as(SALES);
      await server()
        .get(`${listPath}/999/pdf`)
        .set('Authorization', authorization)
        .expect(404);
      await server()
        .get(`${listPath}/abc/pdf`)
        .set('Authorization', authorization)
        .expect(400);
    });
  });

  describe('POST /api/me/invoices/:id/email', () => {
    it('sends the invoice email again for the owner', async () => {
      const res = await server()
        .post('/api/me/invoices/7/email')
        .set('Authorization', await as(OWNER));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ emailStatus: 'sent' });
      expect(res.headers['cache-control']).toBe('private, no-store');
    });

    it('answers 404 when the invoice belongs to another customer', async () => {
      const res = await server()
        .post('/api/me/invoices/7/email')
        .set('Authorization', await as(OTHER));

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        statusCode: 404,
        message: 'Invoice not found.',
        error: 'Not Found',
      });
    });

    it('answers 401 without a token', async () => {
      const res = await server().post('/api/me/invoices/7/email');

      expect(res.status).toBe(401);
    });
  });
});
