import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createTestJwt } from './helpers/jwt.js';
import { makeProfile } from './helpers/profile.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { JWKS } from '../src/auth/jwks.js';
import { FieldEncryptionService } from '../src/common/crypto/field-encryption.service.js';
import { MAIL_TRANSPORT } from '../src/mail/mail.transport.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../src/supabase/supabase-admin.service.js';

describe('Authentication and role protection (e2e)', () => {
  let app: INestApplication;
  let jwt: Awaited<ReturnType<typeof createTestJwt>>;
  const profiles = new Map<string, ReturnType<typeof makeProfile>>();
  const prisma = {
    profile: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          profiles.get(where.id) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: object }) => makeProfile(data)),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<ReturnType<typeof makeProfile>>;
        }) => {
          const profile = profiles.get(where.id)!;
          if (data.taxIdEncrypted !== undefined)
            profile.taxIdEncrypted = data.taxIdEncrypted;
          if (data.homeAddress !== undefined)
            profile.homeAddress = data.homeAddress;
          return profile;
        },
      ),
    },
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };
  const createUser = vi.fn();
  const generateLink = vi.fn();
  const deleteUser = vi.fn();
  const sendMail = vi.fn();
  let encryption: InstanceType<typeof FieldEncryptionService>;

  const bearer = async (id: string) => `Bearer ${await jwt.sign({ sub: id })}`;

  beforeAll(async () => {
    jwt = await createTestJwt();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(JWKS)
      .useValue(jwt.jwks)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(SupabaseAdminService)
      .useValue({ auth: { createUser, generateLink, deleteUser } })
      .overrideProvider(MAIL_TRANSPORT)
      .useValue({ sendMail })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    encryption = app.get(FieldEncryptionService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    profiles.clear();
    createUser.mockReset();
    generateLink.mockReset();
    deleteUser.mockReset();
    sendMail.mockReset();
    prisma.profile.create.mockClear();
    prisma.profile.update.mockClear();
    profiles.set(
      'customer-1',
      makeProfile({ id: 'customer-1', role: 'customer', taxIdEncrypted: null }),
    );
    profiles.set(
      'product-1',
      makeProfile({ id: 'product-1', role: 'product_manager' }),
    );
    profiles.set(
      'sales-1',
      makeProfile({ id: 'sales-1', role: 'sales_manager' }),
    );
    profiles.set(
      'support-1',
      makeProfile({ id: 'support-1', role: 'support_agent' }),
    );
  });

  it('serves the public health check without a token', async () => {
    await request(app.getHttpServer())
      .get('/api/health')
      .expect(200, { status: 'ok' });
  });

  it('rejects /auth/me without a token', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });

  it('rejects /auth/me with a garbage token', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', 'Bearer nonsense')
      .expect(401);
  });

  it('returns the profile of the signed-in user, including the decrypted tax ID', async () => {
    profiles.set(
      'customer-1',
      makeProfile({
        id: 'customer-1',
        taxIdEncrypted: encryption.encrypt('TR-308-58-991'),
      }),
    );
    const response = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', await bearer('customer-1'))
      .expect(200);

    expect(response.body).toMatchObject({
      id: 'customer-1',
      role: 'customer',
      taxId: 'TR-308-58-991',
    });
  });

  it('returns each customer only their own profile details (SCRUM-65)', async () => {
    profiles.set(
      'customer-1',
      makeProfile({
        id: 'customer-1',
        fullName: 'Ayşe Yılmaz',
        email: 'ayse@example.com',
        homeAddress: 'Orta Mah. 12, Tuzla, Istanbul',
        taxIdEncrypted: null,
      }),
    );
    profiles.set(
      'customer-2',
      makeProfile({
        id: 'customer-2',
        fullName: 'Mert Kaya',
        email: 'mert@example.com',
        homeAddress: 'Moda, Kadıköy, Istanbul',
        taxIdEncrypted: null,
      }),
    );

    const first = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', await bearer('customer-1'))
      .expect(200);
    const second = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', await bearer('customer-2'))
      .expect(200);

    expect(first.body).toMatchObject({
      id: 'customer-1',
      fullName: 'Ayşe Yılmaz',
      email: 'ayse@example.com',
      homeAddress: 'Orta Mah. 12, Tuzla, Istanbul',
    });
    expect(second.body).toMatchObject({
      id: 'customer-2',
      fullName: 'Mert Kaya',
      email: 'mert@example.com',
      homeAddress: 'Moda, Kadıköy, Istanbul',
    });
    expect(first.body.email).not.toBe(second.body.email);
  });

  it('rejects a valid token whose user has no profile', async () => {
    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', await bearer('ghost'))
      .expect(401);
  });

  describe('PATCH /api/auth/me', () => {
    it('requires a signed-in customer', async () => {
      const data = { taxId: 'TR-308' };
      await request(app.getHttpServer())
        .patch('/api/auth/me')
        .send(data)
        .expect(401);
      await request(app.getHttpServer())
        .patch('/api/auth/me')
        .set('Authorization', await bearer('sales-1'))
        .send(data)
        .expect(403);
      expect(prisma.profile.update).not.toHaveBeenCalled();
    });

    it('edits one field at a time and returns the updated profile', async () => {
      const token = await bearer('customer-1');
      const { homeAddress } = profiles.get('customer-1')!;
      const tax = await request(app.getHttpServer())
        .patch('/api/auth/me')
        .set('Authorization', token)
        .send({ taxId: '  TR-308  ' })
        .expect(200);
      expect(tax.body).toMatchObject({
        id: 'customer-1',
        taxId: 'TR-308',
        homeAddress,
      });
      expect(tax.body).not.toHaveProperty('taxIdEncrypted');
      const encrypted = profiles.get('customer-1')!.taxIdEncrypted!;
      expect(encryption.decrypt(encrypted)).toBe('TR-308');

      const address = await request(app.getHttpServer())
        .patch('/api/auth/me')
        .set('Authorization', token)
        .send({ homeAddress: '  Updated address, Istanbul  ' })
        .expect(200);
      expect(address.body).toMatchObject({
        id: 'customer-1',
        taxId: 'TR-308',
        homeAddress: 'Updated address, Istanbul',
      });
      expect(profiles.get('customer-1')!.taxIdEncrypted).toBe(encrypted);
    });

    it.each([
      { taxId: 'bad/id' },
      { homeAddress: '   ' },
      { taxId: null },
      { homeAddress: null },
      { id: 'sales-1', taxId: 'TR-308' },
      { role: 'sales_manager' },
    ])('rejects invalid or non-editable profile fields (%j)', async (data) => {
      await request(app.getHttpServer())
        .patch('/api/auth/me')
        .set('Authorization', await bearer('customer-1'))
        .send(data)
        .expect(400);
      expect(prisma.profile.update).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['product-manager', 'product-1'],
    ['sales-manager', 'sales-1'],
    ['support-agent', 'support-1'],
  ])('GET /api/staff/%s', (area, ownerId) => {
    it('is open to its own role', async () => {
      await request(app.getHttpServer())
        .get(`/api/staff/${area}`)
        .set('Authorization', await bearer(ownerId))
        .expect(200);
    });

    it('is closed to a customer', async () => {
      await request(app.getHttpServer())
        .get(`/api/staff/${area}`)
        .set('Authorization', await bearer('customer-1'))
        .expect(403);
    });

    it('is closed to every other staff role', async () => {
      for (const other of ['product-1', 'sales-1', 'support-1'].filter(
        (id) => id !== ownerId,
      )) {
        await request(app.getHttpServer())
          .get(`/api/staff/${area}`)
          .set('Authorization', await bearer(other))
          .expect(403);
      }
    });

    it('requires a token', async () => {
      await request(app.getHttpServer()).get(`/api/staff/${area}`).expect(401);
    });
  });

  it('applies a role change on the very next request, without a new token', async () => {
    const token = await bearer('customer-1');
    await request(app.getHttpServer())
      .get('/api/staff/sales-manager')
      .set('Authorization', token)
      .expect(403);

    profiles.set(
      'customer-1',
      makeProfile({ id: 'customer-1', role: 'sales_manager' }),
    );

    await request(app.getHttpServer())
      .get('/api/staff/sales-manager')
      .set('Authorization', token)
      .expect(200);
  });

  describe('POST /api/auth/register', () => {
    const body = {
      fullName: 'Alex Morgan',
      taxId: 'TR-308-58-991',
      email: 'Alex@Example.com',
      homeAddress: '12 Main Street, Istanbul',
      password: 'Rally1234',
    };

    it.each([true, false])(
      'creates an unconfirmed customer and emails the token (with profile details: %s)',
      async (withDetails) => {
        createUser.mockResolvedValue({
          data: { user: { id: 'new-user' } },
          error: null,
        });
        generateLink.mockResolvedValue({
          data: {
            user: { id: 'new-user' },
            properties: { hashed_token: 'new-user-token' },
          },
          error: null,
        });

        const response = await request(app.getHttpServer())
          .post('/api/auth/register')
          .send(
            withDetails
              ? body
              : {
                  fullName: body.fullName,
                  email: body.email,
                  password: body.password,
                },
          )
          .expect(201);

        expect(response.body).toEqual({
          id: 'new-user',
          email: 'alex@example.com',
          role: 'customer',
        });
        expect(createUser).toHaveBeenCalledWith({
          email: 'alex@example.com',
          email_confirm: false,
          password: body.password,
        });
        expect(sendMail).toHaveBeenCalledWith(
          expect.objectContaining({
            to: { address: 'alex@example.com', name: '' },
            text: expect.stringContaining(
              '/auth/confirm#confirm-email=new-user-token',
            ),
          }),
        );
        const stored = prisma.profile.create.mock.calls[0][0].data as Record<
          string,
          unknown
        >;
        expect(stored.role).toBe('customer');
        if (withDetails) {
          expect(String(stored.taxIdEncrypted)).toMatch(/^v1:/);
          expect(stored.homeAddress).toBe(body.homeAddress);
        } else {
          expect(stored.taxIdEncrypted).toBeNull();
          expect(stored.homeAddress).toBeNull();
        }
      },
    );

    it('rejects an attempt to choose a role', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ ...body, role: 'sales_manager' })
        .expect(400);
      expect(createUser).not.toHaveBeenCalled();
    });

    it('rejects a weak password before talking to Supabase', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ ...body, password: 'password' })
        .expect(400);
      expect(createUser).not.toHaveBeenCalled();
    });

    it('answers 409 for an email that is already registered', async () => {
      createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'email_exists', message: 'x' },
      });
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send(body)
        .expect(409);
    });

    // Keep this last in the describe: it uses up the per-IP registration budget.
    it('rate limits repeated registration attempts', async () => {
      createUser.mockResolvedValue({
        data: { user: null },
        error: { code: 'email_exists', message: 'x' },
      });
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 8; attempt++) {
        statuses.push(
          (
            await request(app.getHttpServer())
              .post('/api/auth/register')
              .send(body)
          ).status,
        );
      }
      expect(statuses).toContain(429);
    });
  });
});
