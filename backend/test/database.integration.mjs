// SCRUM-12. The backend against a real PostgreSQL with every migration applied:
// Prisma, the raw SQL in the cart store, the constraints and the access rules.
// Supabase's hosted Auth and JWKS are test doubles; nothing leaves the machine.
//
// Run with `npm run test:database` (see ../../supabase/README.md). The target must be
// an EMPTY local database whose name starts with rally_test_.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { inflateSync } from 'node:zlib';
import { Client } from 'pg';
import sharp from 'sharp';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { ThrottlerStorage } from '@nestjs/throttler';
import { validateDatabaseTestTarget } from './database-target.mjs';

const connectionString = validateDatabaseTestTarget(
  process.env.RALLY_DATABASE_TEST_URL,
);
const db = new Client({ connectionString });
const migrationDir = new URL('../../supabase/migrations/', import.meta.url);
const SEARCH_MIGRATION = '20261122160038_product_search_indexes.sql';
const POPULARITY_MIGRATION = '20261126194500_reset_popularity_to_sales.sql';
const GUEST = randomUUID();

let app, prisma, encryption, privateKey, customer, category, uploadsFolder;
const invoiceEmailFailures = new Set();
const invoiceEmails = [];
const discountEmails = [];
const discountEmailFailures = new Set();
const supportEmails = [];
const confirmationEmails = [];
/** SCRUM-44 and SCRUM-46. Emails about a cancelled order, a refund or a rejected return. */
const orderEmails = [];
const orderEmailFailures = new Set();
/** Product ids by name, filled by the catalogue test. */
const ids = {};

const server = () => request(app.getHttpServer());
const sql = (text, values) => db.query(text, values);
const one = async (text, values) => (await sql(text, values)).rows[0];

async function tokenFor(userId) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: 'database-test' })
    .setSubject(userId)
    .setIssuer('https://test-project.supabase.co/auth/v1')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function insertProduct(fields) {
  const row = {
    stock_quantity: 10,
    discount_rate: '0',
    popularity: 0,
    category_id: category,
    ...fields,
  };
  const { id } = await one(
    `INSERT INTO public.products
       (sku, name, model, serial_number, description, category_id,
        stock_quantity, price, discount_rate, popularity, distributor)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'Test distributor')
     RETURNING id`,
    [
      `SKU-${row.name}`,
      row.name,
      `MODEL-${row.name}`,
      `SN-${row.name}`,
      row.description,
      row.category_id,
      row.stock_quantity,
      row.price,
      row.discount_rate,
      row.popularity,
    ],
  );
  ids[row.name] = id;
  return id;
}

before(async () => {
  await db.connect();
  const existing = await sql(
    "SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')",
  );
  assert.equal(
    existing.rowCount,
    0,
    'Refusing to alter a database containing tables. Create a new empty test database.',
  );
  for (const role of [
    'anon',
    'authenticated',
    'supabase_auth_admin',
    'rally_test_reader',
  ]) {
    const found = await sql('SELECT 1 FROM pg_roles WHERE rolname = $1', [
      role,
    ]);
    if (!found.rowCount) await sql(`CREATE ROLE ${role} NOLOGIN`);
  }
  // The parts of a Supabase project the migrations rely on, including its default
  // grants to the browser roles, which the migrations must take away again.
  await sql(`CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    GRANT USAGE ON SCHEMA public TO anon, authenticated, supabase_auth_admin, rally_test_reader;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;`);
  for (const file of (await readdir(migrationDir))
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    await sql(await readFile(new URL(file, migrationDir), 'utf8'));
  }

  uploadsFolder = await mkdtemp(join(tmpdir(), 'rally-database-uploads-'));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    STORAGE_DRIVER: 'local',
    CATALOGUE_UPLOAD_DIR: join(uploadsFolder, 'catalogue'),
    SUPPORT_UPLOAD_DIR: uploadsFolder,
    DATABASE_URL: connectionString,
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SUPPORT_LINK_SECRET: randomBytes(32).toString('base64'),
    CORS_ORIGIN: 'http://localhost:5173',
  });
  const [
    { Test },
    { AppModule },
    { configureApp },
    { JWKS },
    { PrismaService },
    { FieldEncryptionService },
    { SupabaseAdminService },
    { MAIL_TRANSPORT },
    { INVOICE_RETRY_DELAYS },
  ] = await Promise.all([
    import('@nestjs/testing'),
    import('../dist/app.module.js'),
    import('../dist/app.setup.js'),
    import('../dist/auth/jwks.js'),
    import('../dist/prisma/prisma.service.js'),
    import('../dist/common/crypto/field-encryption.service.js'),
    import('../dist/supabase/supabase-admin.service.js'),
    import('../dist/mail/mail.transport.js'),
    import('../dist/invoices/invoices.service.js'),
  ]);
  const keys = await generateKeyPair('ES256');
  privateKey = keys.privateKey;
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: 'database-test',
    alg: 'ES256',
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    // All tests come from one address, so together they go over the API's limit of 100 requests a
    // minute for one route. That limit is not what these tests are about.
    .overrideProvider(ThrottlerStorage)
    .useValue({
      increment: async () => ({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
    })
    .overrideProvider(JWKS)
    .useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(SupabaseAdminService)
    .useValue({
      auth: {
        async createUser({ email_confirm }) {
          assert.equal(email_confirm, false);
          const id = randomUUID();
          await sql('INSERT INTO auth.users (id) VALUES ($1)', [id]);
          return { data: { user: { id } }, error: null };
        },
        async generateLink({ type, email }) {
          assert.equal(type, 'signup');
          const user = await one(
            'SELECT id FROM public.profiles WHERE email = $1',
            [email],
          );
          return {
            data: { user, properties: { hashed_token: 'signup-token' } },
            error: null,
          };
        },
        async deleteUser(id) {
          await sql('DELETE FROM auth.users WHERE id = $1', [id]);
          return { error: null };
        },
        async getUserById(id) {
          const row = await one(
            'SELECT email FROM public.profiles WHERE id = $1',
            [id],
          );
          return {
            data: {
              user: { id, email: row?.email, email_confirmed_at: '2026-11-01' },
            },
            error: null,
          };
        },
      },
    })
    .overrideProvider(INVOICE_RETRY_DELAYS)
    .useValue([0, 0, 0])
    .overrideProvider(MAIL_TRANSPORT)
    .useValue({
      async sendMail(message) {
        if (message.subject === 'RALLY wishlist discount') {
          const to = message.to.address;
          // This connection cannot see an uncommitted row from the pricing transaction.
          const row = await one(
            `SELECT n.id FROM public.notifications n
             JOIN public.profiles p ON p.id = n.user_id
             WHERE p.email = $1 AND n.type = 'discount'
               AND n.title || chr(10) || chr(10) || n.body = $2`,
            [to, message.text],
          );
          discountEmails.push({ to, text: message.text, committed: Boolean(row) });
          if (discountEmailFailures.has(to)) throw new Error('Test SMTP failure');
          return { accepted: [to] };
        }
        if (message.subject === 'Confirm your RALLY email address') {
          confirmationEmails.push(message);
          return;
        }
        if (
          /^Your RALLY order RLY-[0-9A-F]+ has been cancelled$/.test(message.subject) ||
          /^Your refund for return RET-[0-9A-F]+ has been approved$/.test(message.subject) ||
          /^Update on your return request RET-[0-9A-F]+$/.test(message.subject)
        ) {
          const to = message.to.address;
          orderEmails.push({ to, subject: message.subject, text: message.text, html: message.html });
          if (orderEmailFailures.has(to)) throw new Error('Test SMTP failure');
          return { accepted: [to] };
        }
        if (!message.attachments) {
          supportEmails.push(message);
          return;
        }
        const invoice = await one(
          'SELECT email_status FROM public.invoices WHERE invoice_number = $1',
          [message.attachments[0].filename.replace(/\.pdf$/, '')],
        );
        invoiceEmails.push({ message, statusAtSend: invoice?.email_status });
        if (invoiceEmailFailures.has(message.to))
          throw Object.assign(new Error('Test SMTP failure'), {
            code: 'ECONNREFUSED',
          });
      },
    })
    .compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
  encryption = app.get(FieldEncryptionService);
});

after(async () => {
  if (app) await app.close();
  await db.end();
  if (uploadsFolder) await rm(uploadsFolder, { recursive: true, force: true });
});

void test('registration and a signed JWT reach /me through the real UUID profile', async () => {
  const created = await server()
    .post('/api/auth/register')
    .send({
      fullName: 'Database Test',
      taxId: 'TEST-ONLY-308',
      email: 'db-test@example.invalid',
      homeAddress: 'Test address 308',
      password: 'TestPassword308',
    })
    .expect(201);
  customer = created.body;
  assert.match(customer.id, /^[0-9a-f-]{36}$/);
  assert.equal(confirmationEmails.length, 1);
  assert.equal(confirmationEmails[0].to.address, customer.email);
  assert.match(
    confirmationEmails[0].text,
    /\/auth\/confirm#confirm-email=signup-token/,
  );

  const me = await server()
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${await tokenFor(customer.id)}`)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.equal(me.body.id, customer.id);
  assert.equal(me.body.role, 'customer');
  assert.equal(me.body.taxId, 'TEST-ONLY-308');

  const profile = await prisma.profile.findUniqueOrThrow({
    where: { id: customer.id },
  });
  assert.match(profile.taxIdEncrypted, /^v1:/);
  assert.ok(!profile.taxIdEncrypted.includes('TEST-ONLY-308'));

  await sql('SET ROLE supabase_auth_admin');
  try {
    const hook = await one(
      'SELECT public.custom_access_token_hook($1::jsonb) AS event',
      [JSON.stringify({ user_id: customer.id, claims: {} })],
    );
    assert.equal(hook.event.claims.user_role, 'customer');
  } finally {
    await sql('RESET ROLE');
  }
});

void test('the catalogue searches names and descriptions and sorts by the price paid', async () => {
  ({ id: category } = await one(
    "INSERT INTO public.categories (name, slug) VALUES ('Running', 'running') RETURNING id",
  ));
  await insertProduct({
    name: 'Trail Runner',
    description: 'Grippy shoe for muddy paths',
    price: '120.00',
    discount_rate: '50',
    popularity: 90,
  });
  await insertProduct({
    name: 'Road Racer',
    description: 'Light running SHOE',
    price: '80.00',
    popularity: 70,
  });
  await insertProduct({
    name: '100% Wool Socks',
    description: 'Warm socks',
    price: '15.00',
    popularity: 50,
  });
  await insertProduct({
    name: 'Sold Out Cap',
    description: 'Cap',
    price: '20.00',
    stock_quantity: 0,
    popularity: 10,
  });

  const names = (res) => res.body.map((p) => p.name);
  const shoes = await server().get('/api/products?q=SHOE').expect(200);
  assert.deepEqual(names(shoes), ['Trail Runner', 'Road Racer']);
  const words = await server().get('/api/products?q=muddy%20trail').expect(200);
  assert.deepEqual(names(words), ['Trail Runner']);
  // % must match only itself; unescaped it matched every product.
  const percent = await server().get('/api/products?q=%25').expect(200);
  assert.deepEqual(names(percent), ['100% Wool Socks']);

  // 120.00 with 50% off is 60.00, below the 80.00 road shoe.
  const cheap = await server()
    .get('/api/products?category=running&sort=price-asc')
    .expect(200);
  assert.deepEqual(names(cheap), [
    '100% Wool Socks',
    'Sold Out Cap',
    'Trail Runner',
    'Road Racer',
  ]);
  assert.equal(cheap.body[2].price, 60);
  const outOfStock = cheap.body.find((p) => p.name === 'Sold Out Cap');
  assert.equal(outOfStock.inStock, false);
});

void test('the guest cart is stored and locked in PostgreSQL', async () => {
  const cart = (path = '') => `/api/cart${path}`;
  const add = (body) =>
    server().post(cart('/items')).set('X-Cart-Token', GUEST).send(body);

  await add({ productId: String(ids['Road Racer']), quantity: 2 }).expect(201);
  // Two adds at once: the row lock makes the second wait and see the first.
  await Promise.all([
    add({ productId: String(ids['Trail Runner']) }).expect(201),
    add({ productId: String(ids['Trail Runner']) }).expect(201),
  ]);
  const view = await server()
    .get(cart())
    .set('X-Cart-Token', GUEST)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.deepEqual(
    view.body.items.map((i) => [i.name, i.quantity, i.price, i.lineTotal]),
    [
      ['Road Racer', 2, 80, 160],
      ['Trail Runner', 2, 60, 120],
    ],
  );
  assert.equal(view.body.total, 280);

  const tooMany = await add({
    productId: String(ids['Road Racer']),
    quantity: 9,
  });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.message, 'Only 10 left in stock.');
  const soldOut = await add({ productId: String(ids['Sold Out Cap']) });
  assert.equal(soldOut.body.message, 'This product is out of stock.');

  await server()
    .patch(cart(`/items/${ids['Road Racer']}`))
    .set('X-Cart-Token', GUEST)
    .send({ quantity: 3 })
    .expect(200);
  const rows = await sql(
    `SELECT p.name, i.quantity FROM public.cart_items i
       JOIN public.carts c ON c.id = i.cart_id
       JOIN public.products p ON p.id = i.product_id
      WHERE c.guest_token = $1 ORDER BY i.id`,
    [GUEST],
  );
  assert.deepEqual(rows.rows, [
    { name: 'Road Racer', quantity: 3 },
    { name: 'Trail Runner', quantity: 2 },
  ]);
});

void test('logging in moves the guest cart into the customer cart', async () => {
  const auth = `Bearer ${await tokenFor(customer.id)}`;
  await server()
    .post('/api/me/cart/items')
    .set('Authorization', auth)
    .send({ productId: String(ids['Road Racer']), quantity: 8 })
    .expect(201);

  const merged = await server()
    .post('/api/me/cart/merge')
    .set('Authorization', auth)
    .set('X-Cart-Token', GUEST)
    .expect(200);
  // 8 + 3 Road Racers are capped at the stock of 10.
  assert.deepEqual(
    merged.body.items.map((i) => [i.name, i.quantity]),
    [
      ['Road Racer', 10],
      ['Trail Runner', 2],
    ],
  );
  const guest = await server().get('/api/cart').set('X-Cart-Token', GUEST);
  assert.deepEqual(guest.body, { items: [], total: 0 });
  const owner = await one(
    'SELECT user_id FROM public.carts WHERE user_id = $1',
    [customer.id],
  );
  assert.equal(owner.user_id, customer.id);
});

void test('two merges of the same guest cart at the same time copy it once', async () => {
  const racerGuest = randomUUID();
  const auth = `Bearer ${await tokenFor(customer.id)}`;
  await sql(
    `DELETE FROM public.cart_items WHERE cart_id =
       (SELECT id FROM public.carts WHERE user_id = $1)`,
    [customer.id],
  );
  await server()
    .post('/api/cart/items')
    .set('X-Cart-Token', racerGuest)
    .send({ productId: String(ids['Road Racer']), quantity: 3 })
    .expect(201);

  // Both requests see the guest cart at once. The guest row lock makes the second merge wait
  // for the first, then it finds the guest cart empty and copies nothing.
  await Promise.all([
    server()
      .post('/api/me/cart/merge')
      .set('Authorization', auth)
      .set('X-Cart-Token', racerGuest)
      .expect(200),
    server()
      .post('/api/me/cart/merge')
      .set('Authorization', auth)
      .set('X-Cart-Token', racerGuest)
      .expect(200),
  ]);

  const owned = await server()
    .get('/api/me/cart')
    .set('Authorization', auth)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.deepEqual(
    owned.body.items.map((i) => [i.name, i.quantity]),
    [['Road Racer', 3]],
  );
  const guest = await server().get('/api/cart').set('X-Cart-Token', racerGuest);
  assert.deepEqual(guest.body, { items: [], total: 0 });
});

void test('a merge without a guest cart inserts no cart row', async () => {
  // The frontend merges on every page load of a signed-in customer, usually with no guest cart.
  const auth = `Bearer ${await tokenFor(customer.id)}`;
  const unknownGuest = randomUUID();
  const before = await one('SELECT count(*)::int AS carts FROM public.carts');

  await server()
    .post('/api/me/cart/merge')
    .set('Authorization', auth)
    .set('X-Cart-Token', unknownGuest)
    .expect(200);

  const after = await one('SELECT count(*)::int AS carts FROM public.carts');
  assert.equal(after.carts, before.carts);
  const guest = await one(
    'SELECT count(*)::int AS carts FROM public.carts WHERE guest_token = $1',
    [unknownGuest],
  );
  assert.equal(guest.carts, 0);
});

void test('constraints reject impossible products and cart rows', async () => {
  const product = ids['Road Racer'];
  for (const change of [
    'stock_quantity = -1',
    'price = -1',
    "price = 'NaN'",
    'cost = -1',
    "cost = 'NaN'",
    'discount_rate = 101',
    "discount_rate = 'NaN'",
  ]) {
    await assert.rejects(
      sql(`UPDATE public.products SET ${change} WHERE id = $1`, [product]),
      { code: '23514' },
      change,
    );
  }
  await assert.rejects(sql('INSERT INTO public.carts DEFAULT VALUES'), {
    code: '23514',
  });
  await assert.rejects(
    sql('INSERT INTO public.carts (user_id) VALUES ($1)', [randomUUID()]),
    { code: '23503' },
  );
  await assert.rejects(
    sql('INSERT INTO public.carts (user_id) VALUES ($1)', [customer.id]),
    { code: '23505' },
  );
  await assert.rejects(sql('UPDATE public.cart_items SET quantity = 0'), {
    code: '23514',
  });
});

void test('an order keeps its product and customer from being deleted', async () => {
  const { id: order } = await one(
    `INSERT INTO public.orders
       (order_number, user_id, subtotal, total_amount, delivery_recipient, delivery_address)
     VALUES ('TEST-308', $1, 80, 80, 'Database Test', 'Test address 308')
     RETURNING id`,
    [customer.id],
  );
  await sql(
    `INSERT INTO public.order_items
       (order_id, product_id, product_name, quantity, unit_list_price, unit_price_paid, line_total)
     VALUES ($1, $2, 'Road Racer', 1, 80, 80, 80)`,
    [order, ids['Road Racer']],
  );
  await assert.rejects(
    sql("UPDATE public.orders SET total_amount = 'NaN' WHERE id = $1", [order]),
    { code: '23514' },
  );
  await assert.rejects(
    sql('DELETE FROM public.products WHERE id = $1', [ids['Road Racer']]),
    { code: '23503' },
  );
  await assert.rejects(
    sql('DELETE FROM auth.users WHERE id = $1', [customer.id]),
    { code: '23503' },
  );
});

const checkoutInput = {
  deliveryRecipient: 'Checkout Recipient',
  deliveryAddress: 'New delivery address, Istanbul',
  cardholderName: 'Checkout Cardholder',
  cardNumber: '4242 4242 4242 4242',
  expiry: '12/99',
  cvv: '9731',
};

async function checkoutCustomer() {
  const id = randomUUID();
  await sql('INSERT INTO auth.users (id) VALUES ($1)', [id]);
  const profile = await prisma.profile.create({
    data: {
      id,
      email: `${id}@example.test`,
      fullName: 'Checkout Customer',
      taxIdEncrypted: encryption.encrypt('TEST-ONLY-308'),
      homeAddress: 'Original profile address, Istanbul',
    },
    select: { email: true },
  });
  return {
    id,
    email: profile.email,
    authorization: `Bearer ${await tokenFor(id)}`,
  };
}

async function cartAdd(account, productId, quantity = 1, variantId) {
  await server()
    .post('/api/me/cart/items')
    .set('Authorization', account.authorization)
    .send({ productId, quantity, variantId })
    .expect(201);
}

async function reviewedCartFor(account) {
  const { body: cart } = await server()
    .get('/api/me/cart')
    .set('Authorization', account.authorization)
    .expect(200);
  const subtotalCents = Math.round(cart.total * 100);
  const deliveryCents = cart.items.length > 0 && subtotalCents < 7500 ? 800 : 0;
  return {
    items: cart.items.map(({ productId, variantId, quantity, lineTotal }) => ({
      productId,
      ...(variantId ? { variantId } : {}),
      quantity,
      lineTotalCents: Math.round(lineTotal * 100),
    })),
    totalCents:
      subtotalCents + deliveryCents + Math.round((subtotalCents * 8) / 100),
  };
}

const checkout = (account, reviewedCart, overrides = {}) =>
  server()
    .post('/api/me/checkout')
    .set('Authorization', account.authorization)
    .send({ ...checkoutInput, reviewedCart, ...overrides });

const checkoutProduct = (name, options = {}) =>
  insertProduct({
    name,
    description: 'A checkout test product',
    price: '20.00',
    ...options,
  });

async function productStock(productId) {
  return one(
    'SELECT stock_quantity, popularity FROM public.products WHERE id = $1',
    [productId],
  );
}

async function checkoutCounts(account) {
  return one(
    `SELECT
    (SELECT count(*) FROM orders WHERE user_id = $1)::int AS orders,
    (SELECT count(*) FROM order_items JOIN orders ON orders.id = order_id WHERE user_id = $1)::int AS items,
    (SELECT count(*) FROM payments JOIN orders ON orders.id = order_id WHERE user_id = $1)::int AS payments,
    (SELECT count(*) FROM deliveries WHERE customer_id = $1)::int AS deliveries,
    (SELECT count(*) FROM invoices WHERE user_id = $1)::int AS invoices,
    (SELECT count(*) FROM cart_items JOIN carts ON carts.id = cart_id WHERE user_id = $1)::int AS cart_items`,
    [account.id],
  );
}

async function waitForInvoiceEmail(invoiceId) {
  const where = { id: BigInt(invoiceId) };
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const invoice = await prisma.invoice.findUniqueOrThrow({ where });
    if (invoice.emailStatus !== 'pending') return invoice;
    await delay(20);
  }
  assert.fail(`Invoice ${invoiceId} email remained pending.`);
}

void test('registration defers profile details to a successful first order and lets the customer edit them', async () => {
  const { body: account } = await server()
    .post('/api/auth/register')
    .send({
      fullName: 'First Order Customer',
      email: 'first-order@example.invalid',
      password: 'TestPassword308',
    })
    .expect(201);
  account.authorization = `Bearer ${await tokenFor(account.id)}`;
  const me = () =>
    server().get('/api/auth/me').set('Authorization', account.authorization);
  const patchMe = (details) =>
    server()
      .patch('/api/auth/me')
      .set('Authorization', account.authorization)
      .send(details);
  const profile = () =>
    prisma.profile.findUniqueOrThrow({ where: { id: account.id } });
  const product = await checkoutProduct('First order product');
  await cartAdd(account, product);
  const reviewedCart = await reviewedCartFor(account);
  const missing = await me().expect(200);
  assert.equal(missing.body.taxId, null);
  assert.equal(missing.body.homeAddress, null);

  const refused = await checkout(account, reviewedCart).expect(400);
  assert.equal(refused.body.message, 'Enter your tax ID to place an order.');
  const taxId = 'TR-FIRST-308';
  await checkout(account, { ...reviewedCart, totalCents: 1 }, { taxId }).expect(
    409,
  );
  assert.equal((await checkoutCounts(account)).orders, 0);
  const stillMissing = await profile();
  assert.equal(stillMissing.taxIdEncrypted, null);
  assert.equal(stillMissing.homeAddress, null);

  // A gift without an own address: the order works, and the other person's address is not saved.
  const gift = await checkout(account, reviewedCart, { taxId }).expect(201);
  assert.equal((await profile()).homeAddress, null);
  await waitForInvoiceEmail(gift.body.invoiceId);
  await cartAdd(account, product);

  const homeAddress = 'Own address 5, Izmir';
  const first = await checkout(account, await reviewedCartFor(account), { homeAddress }).expect(201);
  const saved = await me().expect(200);
  assert.equal(saved.body.taxId, taxId);
  assert.equal(saved.body.homeAddress, homeAddress);
  assert.equal(encryption.decrypt((await profile()).taxIdEncrypted), taxId);
  await waitForInvoiceEmail(first.body.invoiceId);

  const edited = {
    taxId: 'TR-EDIT-308',
    homeAddress: 'Edited home address, Istanbul',
  };
  const updated = await patchMe(edited).expect(200);
  assert.equal(updated.body.taxId, edited.taxId);
  assert.equal(updated.body.homeAddress, edited.homeAddress);
  await cartAdd(account, product);
  const repeat = await checkout(account, await reviewedCartFor(account), {
    deliveryAddress: 'Different delivery address, Istanbul',
  }).expect(201);
  const afterRepeat = await me().expect(200);
  assert.equal(afterRepeat.body.taxId, edited.taxId);
  assert.equal(afterRepeat.body.homeAddress, edited.homeAddress);
  await waitForInvoiceEmail(repeat.body.invoiceId);
});

void test('checkout commits product and address snapshots, payment, deliveries and invoice before sending email', async () => {
  const account = await checkoutCustomer();
  const product = await checkoutProduct('Checkout discounted product', {
    price: '19.99',
    discount_rate: '50',
  });
  const other = await checkoutProduct('Checkout second product', {
    price: '5.00',
  });
  await cartAdd(account, product, 2);
  await cartAdd(account, other);

  const res = await checkout(account, await reviewedCartFor(account)).expect(
    201,
  );
  const { orderId, orderNumber, invoiceId } = res.body;
  assert.deepEqual(Object.keys(res.body).sort(), [
    'invoiceId',
    'orderId',
    'orderNumber',
  ]);
  assert.match(orderId, /^\d+$/);
  assert.match(invoiceId, /^\d+$/);
  await waitForInvoiceEmail(invoiceId);
  const record = await one(
    `SELECT row_to_json(orders) AS order, row_to_json(invoices) AS invoice,
    (SELECT json_agg(order_items ORDER BY id) FROM order_items WHERE order_id = orders.id) AS lines,
    (SELECT json_agg(deliveries ORDER BY id) FROM deliveries WHERE order_id = orders.id) AS deliveries,
    (SELECT row_to_json(payments) FROM payments WHERE order_id = orders.id) AS payment
    FROM orders JOIN invoices ON invoices.order_id = orders.id WHERE orders.id = $1`,
    [orderId],
  );
  const { order, invoice, lines, deliveries, payment } = record;
  assert.equal(order.order_number, orderNumber);
  assert.equal(order.user_id, account.id);
  assert.equal(order.status, 'processing');
  assert.equal(order.delivery_recipient, checkoutInput.deliveryRecipient);
  assert.equal(order.delivery_address, checkoutInput.deliveryAddress);
  assert.equal(order.subtotal, 25);
  assert.equal(order.discount_total, 19.98);
  assert.equal(order.tax_amount, 2);
  assert.equal(order.delivery_fee, 8);
  assert.equal(order.total_amount, 35);
  assert.equal(String(invoice.id), invoiceId);
  // Requirement 17: the invoice is encrypted in the database and readable for its owner.
  assert.match(invoice.billed_to_name, /^v1:/);
  assert.match(invoice.billed_to_address, /^v1:/);
  const shown = await server()
    .get(`/api/me/invoices/${invoiceId}`)
    .set('Authorization', `Bearer ${await tokenFor(account.id)}`)
    .expect(200);
  // The customer who pays, not the person who gets the parcel.
  assert.equal(shown.body.billedTo.name, 'Checkout Customer');
  assert.equal(shown.body.billedTo.address, 'Original profile address, Istanbul');
  assert.equal(shown.body.deliverTo.recipient, checkoutInput.deliveryRecipient);
  assert.equal(shown.body.deliverTo.address, checkoutInput.deliveryAddress);
  assert.equal(invoice.subtotal, order.subtotal);
  assert.equal(invoice.tax_amount, order.tax_amount);
  assert.equal(invoice.delivery_fee, order.delivery_fee);
  assert.equal(invoice.total_amount, order.total_amount);
  assert.equal(invoice.email_status, 'sent');
  assert.ok(invoice.emailed_at);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].product_name, 'Checkout discounted product');
  assert.equal(lines[0].product_model, 'MODEL-Checkout discounted product');
  assert.equal(lines[0].unit_list_price, 19.99);
  assert.equal(lines[0].discount_rate, 50);
  assert.equal(lines[0].unit_price_paid, 10);
  assert.equal(lines[0].line_total, 20);
  assert.deepEqual(
    deliveries.map((row) => [row.order_item_id, row.quantity, row.total_price]),
    lines.map((row) => [row.id, row.quantity, row.line_total]),
  );
  for (const delivery of deliveries) {
    assert.equal(delivery.status, 'processing');
    assert.equal(delivery.customer_id, account.id);
    assert.equal(delivery.delivery_address, checkoutInput.deliveryAddress);
  }
  assert.equal(payment.status, 'succeeded');
  assert.equal(payment.amount, 35);
  assert.equal(payment.card_brand, 'Visa');
  assert.equal(payment.card_last4, '4242');
  assert.ok(payment.transaction_ref);
  assert.equal(invoiceEmails.at(-1).statusAtSend, 'pending');
  assert.equal(invoiceEmails.at(-1).message.to, account.email);
  assert.equal(
    await prisma.cartItem.count({ where: { cart: { userId: account.id } } }),
    0,
  );
  assert.deepEqual(await productStock(product), {
    stock_quantity: 8,
    popularity: 2,
  });
  assert.deepEqual(await productStock(other), {
    stock_quantity: 9,
    popularity: 1,
  });

  const invoiceView = await server()
    .get(`/api/me/invoices/${invoiceId}`)
    .set('Authorization', account.authorization)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.equal(invoiceView.body.deliveryFee, 8);
  assert.equal(invoiceView.body.total, 35);
  for (const payload of [record, res.body, invoiceView.body]) {
    const output = JSON.stringify(payload);
    assert.ok(!output.includes(checkoutInput.cardNumber));
    assert.ok(!output.includes(checkoutInput.cardNumber.replaceAll(' ', '')));
    assert.ok(!output.includes(`"${checkoutInput.cvv}"`));
  }
});

void test('a real order lowers stock on the product page and moves the product up the popularity order', async () => {
  const account = await checkoutCustomer();
  // `idle` is created first, so with equal popularity it comes first (ties are ordered by id).
  // Only the order can move `bought` ahead of it.
  const idle = await checkoutProduct('Popularity idle product');
  const bought = await checkoutProduct('Popularity bought product');
  const listOrder = async () =>
    (await server().get('/api/products').expect(200)).body.map((item) =>
      String(item.id),
    );

  const beforeOrder = await listOrder();
  assert.ok(
    beforeOrder.indexOf(String(idle)) < beforeOrder.indexOf(String(bought)),
    'before any order, the older product comes first',
  );

  await cartAdd(account, bought, 2);
  const { body: placed } = await checkout(
    account,
    await reviewedCartFor(account),
  ).expect(201);
  await waitForInvoiceEmail(placed.invoiceId);

  assert.deepEqual(await productStock(bought), {
    stock_quantity: 8,
    popularity: 2,
  });
  const detail = await server().get(`/api/products/${bought}`).expect(200);
  assert.equal(detail.body.stock, 8);

  // Sales are the only source of popularity, so the product sold moves ahead of the one not sold.
  const afterOrder = await listOrder();
  assert.ok(
    afterOrder.indexOf(String(bought)) < afterOrder.indexOf(String(idle)),
    'after the order, the product that was bought comes first',
  );

  // Re-running the popularity reset migration replaces hand-written seed numbers with real sales.
  await sql('UPDATE public.products SET popularity = 98 WHERE id = $1', [idle]);
  const migration = await readFile(
    new URL(POPULARITY_MIGRATION, migrationDir),
    'utf8',
  );
  await sql(migration);
  await sql(migration);
  assert.equal((await productStock(idle)).popularity, 0);
  assert.equal((await productStock(bought)).popularity, 2);
});

void test('the last item sold makes the product out of stock on the page and in the list', async () => {
  const account = await checkoutCustomer();
  const sold = await checkoutProduct('Sold out product', { stock_quantity: 2 });
  await cartAdd(account, sold, 2);
  const { body: placed } = await checkout(
    account,
    await reviewedCartFor(account),
  ).expect(201);
  await waitForInvoiceEmail(placed.invoiceId);

  assert.equal((await productStock(sold)).stock_quantity, 0);
  const detail = await server().get(`/api/products/${sold}`).expect(200);
  assert.equal(detail.body.stock, 0);
  const list = await server().get('/api/products').expect(200);
  const item = list.body.find((row) => String(row.id) === String(sold));
  assert.ok(item, 'an out-of-stock product stays in the list');
  assert.equal(item.stock, 0);
});

void test('checkout with an invalid card changes no records, product stock or cart items', async () => {
  const account = await checkoutCustomer();
  const product = await checkoutProduct('Checkout decline product');
  await cartAdd(account, product, 2);
  const counts = await checkoutCounts(account);
  const stock = await productStock(product);
  const { body: cart } = await server()
    .get('/api/me/cart')
    .set('Authorization', account.authorization)
    .expect(200);
  const mailCount = invoiceEmails.length;

  await checkout(account, await reviewedCartFor(account), {
    cardNumber: '4242 4242 4242 4243',
  }).expect(400);

  assert.deepEqual(await checkoutCounts(account), counts);
  assert.deepEqual(await productStock(product), stock);
  const { body: unchanged } = await server()
    .get('/api/me/cart')
    .set('Authorization', account.authorization)
    .expect(200);
  assert.deepEqual(unchanged, cart);
  assert.equal(invoiceEmails.length, mailCount);
});

void test('two customers racing for the last item create exactly one order', async () => {
  const first = await checkoutCustomer();
  const second = await checkoutCustomer();
  const product = await checkoutProduct('Checkout last product', {
    stock_quantity: 1,
  });
  await cartAdd(first, product);
  await cartAdd(second, product);
  const [firstCart, secondCart] = await Promise.all([
    reviewedCartFor(first),
    reviewedCartFor(second),
  ]);
  const mailCount = invoiceEmails.length;

  const results = await Promise.all([
    checkout(first, firstCart),
    checkout(second, secondCart),
  ]);

  assert.deepEqual(
    results
      .map((response) => response.status)
      .sort((first, second) => first - second),
    [201, 409],
  );
  const winner = results[0].status === 201 ? first : second;
  const loser = winner === first ? second : first;
  assert.deepEqual(await checkoutCounts(winner), {
    orders: 1,
    items: 1,
    payments: 1,
    deliveries: 1,
    invoices: 1,
    cart_items: 0,
  });
  assert.deepEqual(await checkoutCounts(loser), {
    orders: 0,
    items: 0,
    payments: 0,
    deliveries: 0,
    invoices: 0,
    cart_items: 1,
  });
  assert.deepEqual(await productStock(product), {
    stock_quantity: 0,
    popularity: 1,
  });
  const { invoiceId } = results.find(
    (response) => response.status === 201,
  ).body;
  assert.equal((await waitForInvoiceEmail(invoiceId)).emailStatus, 'sent');
  assert.equal(invoiceEmails.length, mailCount + 1);
});

void test('size stock stays separate when two customers order the last pair of the same size', async () => {
  const first = await checkoutCustomer();
  const second = await checkoutCustomer();
  const productId = await checkoutProduct('Sized running shoe', {
    stock_quantity: 0,
  });
  const createSize = (size, stock) =>
    one(
      `INSERT INTO public.product_variants (product_id, sku, size, stock_quantity)
     VALUES ($1, $2, $3, $4) RETURNING id`,
      [productId, `TEST-SIZED-${size}`, size, stock],
    );
  const { id: size41 } = await createSize('41', 4);
  const { id: size42 } = await createSize('42', 1);
  const { id: size43 } = await createSize('43', 0);

  const detail = await server().get(`/api/products/${productId}`).expect(200);
  assert.equal(detail.body.stock, 5);
  assert.deepEqual(detail.body.sizes, [
    { id: size41, size: '41', stock: 4 },
    { id: size42, size: '42', stock: 1 },
    { id: size43, size: '43', stock: 0 },
  ]);

  const add = (variantId) =>
    server()
      .post('/api/me/cart/items')
      .set('Authorization', first.authorization)
      .send({ productId, variantId });
  assert.match((await add().expect(400)).body.message, /Choose a size/);
  assert.match(
    (await add(size43).expect(400)).body.message,
    /size is out of stock/,
  );

  for (const account of [first, second]) {
    await cartAdd(account, productId, 1, size41);
    await cartAdd(account, productId, 1, size42);
  }
  const [firstCart, secondCart] = await Promise.all([
    reviewedCartFor(first),
    reviewedCartFor(second),
  ]);
  assert.deepEqual(
    firstCart.items.map(({ variantId }) => variantId),
    [size41, size42],
  );

  // A reviewed cart for another size is stale even when the product, quantities and prices match.
  const wrongSize = {
    ...firstCart,
    items: [firstCart.items[0], { ...firstCart.items[1], variantId: size43 }],
  };
  await checkout(first, wrongSize).expect(409);
  assert.deepEqual(await productStock(productId), {
    stock_quantity: 5,
    popularity: 0,
  });

  const results = await Promise.all([
    checkout(first, firstCart),
    checkout(second, secondCart),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort((a, b) => a - b), [201, 409]);
  const winnerIndex = results.findIndex(({ status }) => status === 201);
  const winner = [first, second][winnerIndex];
  const loser = [second, first][winnerIndex];
  const { orderId, invoiceId } = results[winnerIndex].body;
  await waitForInvoiceEmail(invoiceId);
  assert.deepEqual(await checkoutCounts(winner), {
    orders: 1,
    items: 2,
    payments: 1,
    deliveries: 2,
    invoices: 1,
    cart_items: 0,
  });
  assert.deepEqual(await checkoutCounts(loser), {
    orders: 0,
    items: 0,
    payments: 0,
    deliveries: 0,
    invoices: 0,
    cart_items: 2,
  });
  assert.deepEqual(await productStock(productId), {
    stock_quantity: 3,
    popularity: 2,
  });
  assert.deepEqual(
    (
      await sql(
        'SELECT stock_quantity FROM product_variants WHERE product_id = $1 ORDER BY size',
        [productId],
      )
    ).rows.map((row) => row.stock_quantity),
    [3, 0, 0],
  );
  const orders = await server()
    .get('/api/me/orders')
    .set('Authorization', winner.authorization)
    .expect(200);
  const order = orders.body.find(({ id }) => String(id) === orderId);
  assert.deepEqual(
    order.items.map(({ size }) => size),
    ['41', '42'],
  );
  const invoice = await server()
    .get(`/api/me/invoices/${invoiceId}`)
    .set('Authorization', winner.authorization)
    .expect(200);
  assert.deepEqual(
    invoice.body.items.map(({ size }) => size),
    ['41', '42'],
  );

  const manager = await insertStaff(
    'product_manager',
    'size-stock-manager@example.invalid',
  );
  const managerAuth = `Bearer ${await tokenFor(manager)}`;
  const edit = (authorization, body) =>
    server()
      .patch(`/api/staff/product-manager/products/${productId}/stock`)
      .set('Authorization', authorization)
      .send(body);
  const restock = { variantId: size42, expectedStock: 0, stock: 6 };
  await edit(first.authorization, restock).expect(403);
  await edit(managerAuth, { expectedStock: 3, stock: 6 }).expect(400);
  await edit(managerAuth, { ...restock, expectedStock: 1 }).expect(409);
  const updated = await edit(managerAuth, restock).expect(200);
  assert.equal(updated.body.stock, 9);
  assert.equal(updated.body.sizes.find(({ id }) => id === size42).stock, 6);
  const staffList = await server()
    .get('/api/staff/products')
    .set('Authorization', managerAuth)
    .expect(200);
  const staffProduct = staffList.body.find(
    ({ id }) => String(id) === String(productId),
  );
  assert.equal(staffProduct.stock, 9);
  assert.deepEqual(staffProduct.sizes, [
    { id: size41, size: '41', stock: 3 },
    { id: size42, size: '42', stock: 6 },
    { id: size43, size: '43', stock: 0 },
  ]);
});

void test('guest cart items added before sizes existed survive login merge as needsSize and block checkout', async () => {
  const buyer = await checkoutCustomer();
  const guestToken = randomUUID();
  const productId = await checkoutProduct('Upgraded sized shoe', {
    stock_quantity: 5,
  });

  await server()
    .post('/api/cart/items')
    .set('X-Cart-Token', guestToken)
    .send({ productId, quantity: 2 })
    .expect(201);

  const { id: size42 } = await one(
    `INSERT INTO public.product_variants (product_id, sku, size, stock_quantity)
     VALUES ($1, 'TEST-UPGRADED-42', '42', 1) RETURNING id`,
    [productId],
  );

  const beforeLogin = await server()
    .get('/api/cart')
    .set('X-Cart-Token', guestToken)
    .expect(200);
  assert.equal(beforeLogin.body.items.length, 1);
  assert.equal(beforeLogin.body.items[0].productId, String(productId));
  assert.equal(beforeLogin.body.items[0].quantity, 2);
  assert.equal(beforeLogin.body.items[0].needsSize, true);
  assert.equal(beforeLogin.body.items[0].stock, 0);

  const merged = await server()
    .post('/api/me/cart/merge')
    .set('Authorization', buyer.authorization)
    .set('X-Cart-Token', guestToken)
    .expect(200);
  assert.equal(merged.body.items.length, 1);
  assert.equal(merged.body.items[0].productId, String(productId));
  assert.equal(merged.body.items[0].quantity, 2);
  assert.equal(merged.body.items[0].needsSize, true);
  assert.equal(merged.body.items[0].stock, 0);
  assert.equal(merged.body.items[0].variantId, undefined);

  const guestAfter = await server()
    .get('/api/cart')
    .set('X-Cart-Token', guestToken)
    .expect(200);
  assert.deepEqual(guestAfter.body.items, []);

  // Checkout remains blocked until the customer removes the unsized line and picks a size.
  const staleReviewedCart = await reviewedCartFor(buyer);
  await checkout(buyer, staleReviewedCart).expect(409);
  assert.deepEqual(await checkoutCounts(buyer), {
    orders: 0,
    items: 0,
    payments: 0,
    deliveries: 0,
    invoices: 0,
    cart_items: 1,
  });
  assert.deepEqual(await productStock(productId), {
    stock_quantity: 1,
    popularity: 0,
  });

  await server()
    .delete(`/api/me/cart/items/${productId}`)
    .set('Authorization', buyer.authorization)
    .expect(200);
  await cartAdd(buyer, productId, 1, size42);
  const sizedReviewedCart = await reviewedCartFor(buyer);
  const { body: placed } = await checkout(buyer, sizedReviewedCart).expect(201);
  assert.equal((await waitForInvoiceEmail(placed.invoiceId)).emailStatus, 'sent');
  assert.deepEqual(await productStock(productId), {
    stock_quantity: 0,
    popularity: 1,
  });
});

void test('same-cart submissions are serialized and an email failure leaves the order available', async () => {
  const account = await checkoutCustomer();
  const product = await checkoutProduct('Checkout double submit product');
  await cartAdd(account, product, 2);
  const reviewedCart = await reviewedCartFor(account);
  const mailCount = invoiceEmails.length;

  invoiceEmailFailures.add(account.email);
  const results = await Promise.all([
    checkout(account, reviewedCart),
    checkout(account, reviewedCart),
  ]);

  assert.deepEqual(
    results
      .map((response) => response.status)
      .sort((first, second) => first - second),
    [201, 409],
  );
  const { orderId, invoiceId } = results.find(
    (response) => response.status === 201,
  ).body;
  assert.deepEqual(await checkoutCounts(account), {
    orders: 1,
    items: 1,
    payments: 1,
    deliveries: 1,
    invoices: 1,
    cart_items: 0,
  });
  const invoice = await waitForInvoiceEmail(invoiceId);
  assert.equal(String(invoice.orderId), orderId);
  assert.equal(invoice.emailStatus, 'failed');
  assert.ok(invoice.emailError);
  assert.equal(invoice.emailedAt, null);
  await server()
    .get(`/api/me/invoices/${invoiceId}`)
    .set('Authorization', account.authorization)
    .expect(200);
  // A refused connection is tried three times, then the invoice stays failed.
  assert.equal(invoiceEmails.length, mailCount + 3);
});

void test('Prisma preserves timestamp instants on pooled connections with a non-UTC default', async () => {
  const [{ ConfigService }, { PrismaService }] = await Promise.all([
    import('@nestjs/config'),
    import('../dist/prisma/prisma.service.js'),
  ]);
  const nonUtcUrl = new URL(connectionString);
  nonUtcUrl.searchParams.set(
    'options',
    '-c timezone=Europe/Istanbul -c statement_timeout=10000',
  );
  const raw = new Client({ connectionString: nonUtcUrl.href });
  const appPrisma = new PrismaService(
    new ConfigService({ DATABASE_URL: nonUtcUrl.href }),
  );

  try {
    await raw.connect();
    const {
      rows: [expected],
    } = await raw.query(`SELECT
      current_setting('TimeZone') AS timezone,
      '2026-10-01T00:00:00Z'::timestamptz AS instant`);
    assert.equal(expected.timezone, 'Europe/Istanbul');
    assert.equal(expected.instant.toISOString(), '2026-10-01T00:00:00.000Z');

    const readSession = async (client) => {
      const [row] = await client.$queryRaw`SELECT pg_backend_pid() AS pid,
        current_setting('TimeZone') AS timezone,
        current_setting('statement_timeout') AS statement_timeout,
        '2026-10-01T00:00:00Z'::timestamptz AS instant`;
      return row;
    };
    // Keep the transaction's connection checked out while querying another one.
    const [transaction, pooled] = await appPrisma.$transaction(async (tx) => [
      await readSession(tx),
      await readSession(appPrisma),
    ]);
    assert.notEqual(transaction.pid, pooled.pid);
    for (const row of [transaction, pooled]) {
      assert.equal(row.timezone, 'UTC');
      assert.equal(row.statement_timeout, '10s');
      assert.equal(row.instant.toISOString(), expected.instant.toISOString());
    }
  } finally {
    await Promise.all([raw.end(), appPrisma.$disconnect()]);
  }
});

void test('invoice date ranges use Istanbul dates regardless of the PostgreSQL session time zone', async () => {
  const account = await checkoutCustomer();
  for (const [suffix, issuedAt] of [
    ['before', '2026-11-23T20:59:59.999999Z'],
    ['first', '2026-11-23T21:00:00.000000Z'],
    ['last', '2026-11-24T20:59:59.999999Z'],
    ['after', '2026-11-24T21:00:00.000000Z'],
  ]) {
    const order = await one(
      `INSERT INTO orders (order_number, user_id, subtotal, total_amount, delivery_recipient, delivery_address)
       VALUES ($1, $2, 50, 54, 'Test buyer', 'Test address') RETURNING id`,
      [`range-test-${suffix}`, account.id],
    );
    await sql(
      `INSERT INTO invoices (invoice_number, order_id, user_id, billed_to_name, billed_to_address,
                             subtotal, tax_amount, total_amount, issued_at, email_status)
       VALUES ($1, $2, $3, 'Test buyer', 'Test address', 50, 4, 54, $4, 'sent')`,
      [`INV-range-test-${suffix}`, order.id, account.id, issuedAt],
    );
  }

  const [{ PrismaPg }, { PrismaClient }, { InvoicesService }] = await Promise.all([
    import('@prisma/adapter-pg'),
    import('../dist/generated/prisma/client.js'),
    import('../dist/invoices/invoices.service.js'),
  ]);
  const nonUtcUrl = new URL(connectionString);
  nonUtcUrl.searchParams.set('options', '-c timezone=Europe/Istanbul');
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: nonUtcUrl.href }) });
  try {
    const [session] = await client.$queryRaw`SELECT current_setting('TimeZone') AS timezone`;
    assert.equal(session.timezone, 'Europe/Istanbul');
    const invoices = new InvoicesService(client, undefined, encryption);
    const rows = await invoices.listForManagers('2026-11-24', '2026-11-24');
    assert.deepEqual(
      rows.map(({ invoiceNumber, issuedAt }) => [invoiceNumber, issuedAt]),
      [
        ['INV-range-test-last', '2026-11-24T20:59:59.999Z'],
        ['INV-range-test-first', '2026-11-23T21:00:00.000Z'],
      ],
    );
  } finally {
    await client.$disconnect();
  }
});

void test('invoices saved before the encryption are encrypted by the script and stay readable for the owner', async () => {
  const account = await checkoutCustomer();
  const order = await one(
    `INSERT INTO orders (order_number, user_id, subtotal, total_amount, delivery_recipient, delivery_address)
     VALUES ('old-invoice-test', $1, 50, 54, 'Ayşe Yılmaz', 'Moda Caddesi 12') RETURNING id`,
    [account.id],
  );
  const { id } = await one(
    `INSERT INTO invoices (invoice_number, order_id, user_id, billed_to_name, billed_to_address,
                           subtotal, tax_amount, total_amount, email_status)
     VALUES ('INV-old-invoice-test', $1, $2, 'Ayşe Yılmaz', 'Moda Caddesi 12', 50, 4, 54, 'sent') RETURNING id`,
    [order.id, account.id],
  );
  const saved = () => one('SELECT * FROM invoices WHERE id = $1', [id]);
  const billedTo = async () => {
    const res = await server()
      .get(`/api/me/invoices/${id}`)
      .set('Authorization', `Bearer ${await tokenFor(account.id)}`)
      .expect(200);
    return [res.body.billedTo.name, res.body.billedTo.address];
  };
  const { encryptOldInvoices } = await import('../dist/invoices/encrypt-old-invoices.js');
  const readable = "SELECT count(*)::int AS n FROM invoices WHERE billed_to_name NOT LIKE 'v1:%' OR billed_to_address NOT LIKE 'v1:%'";
  const before = await saved();
  const { n } = await one(readable);
  assert.deepEqual(await billedTo(), ['Ayşe Yılmaz', 'Moda Caddesi 12']);

  assert.deepEqual(await encryptOldInvoices(prisma, encryption, false), { readable: n, encrypted: 0 });
  assert.deepEqual(await saved(), before);

  assert.deepEqual(await encryptOldInvoices(prisma, encryption, true), { readable: n, encrypted: n });
  assert.equal((await one(readable)).n, 0);
  const after = await saved();
  assert.match(after.billed_to_name, /^v1:/);
  assert.match(after.billed_to_address, /^v1:/);
  // Nothing else on the invoice changes.
  const others = ({ billed_to_name: _name, billed_to_address: _address, ...rest }) => rest;
  assert.deepEqual(others(after), others(before));
  assert.deepEqual(await billedTo(), ['Ayşe Yılmaz', 'Moda Caddesi 12']);
  assert.deepEqual(await encryptOldInvoices(prisma, encryption, true), { readable: 0, encrypted: 0 });
});

void test('stock failure on a later cart line rolls back earlier product changes', async () => {
  const account = await checkoutCustomer();
  const first = await checkoutProduct('Checkout rollback first product');
  const second = await checkoutProduct('Checkout rollback second product');
  await cartAdd(account, first);
  await cartAdd(account, second);
  const reviewedCart = await reviewedCartFor(account);
  await sql('UPDATE public.products SET stock_quantity = 0 WHERE id = $1', [
    second,
  ]);
  const before = await checkoutCounts(account);

  const response = await checkout(account, reviewedCart).expect(409);
  assert.match(response.body.message, /requested quantity/);

  assert.deepEqual(await checkoutCounts(account), before);
  assert.deepEqual(await productStock(first), {
    stock_quantity: 10,
    popularity: 0,
  });
  assert.deepEqual(await productStock(second), {
    stock_quantity: 0,
    popularity: 0,
  });
});

void test('checkout requires reconfirmation when cart quantities, line prices or the total change', async () => {
  const account = await checkoutCustomer();
  const first = await checkoutProduct('Checkout reviewed first product');
  const second = await checkoutProduct('Checkout reviewed second product');
  await cartAdd(account, first);
  await cartAdd(account, second);
  const initialCart = await reviewedCartFor(account);
  const before = await checkoutCounts(account);
  const mailCount = invoiceEmails.length;

  await cartAdd(account, first);
  await checkout(account, initialCart).expect(409);

  const quantityUpdated = await reviewedCartFor(account);
  // The updated line prices still add up to the previous subtotal.
  await sql('UPDATE public.products SET price = $2 WHERE id = $1', [
    first,
    '21.00',
  ]);
  await sql('UPDATE public.products SET price = $2 WHERE id = $1', [
    second,
    '18.00',
  ]);
  const refreshed = await reviewedCartFor(account);
  assert.equal(refreshed.totalCents, quantityUpdated.totalCents);
  await checkout(account, quantityUpdated).expect(409);
  await checkout(account, {
    ...refreshed,
    totalCents: refreshed.totalCents - 1,
  }).expect(409);

  assert.deepEqual(await checkoutCounts(account), before);
  assert.deepEqual(await reviewedCartFor(account), refreshed);
  assert.deepEqual(await productStock(first), {
    stock_quantity: 10,
    popularity: 0,
  });
  assert.deepEqual(await productStock(second), {
    stock_quantity: 10,
    popularity: 0,
  });
  assert.equal(invoiceEmails.length, mailCount);

  const { body } = await checkout(account, refreshed).expect(201);
  assert.equal((await waitForInvoiceEmail(body.invoiceId)).emailStatus, 'sent');
});

void test('sales analytics reports exact checkout snapshots across Istanbul dates with role isolation', async () => {
  const account = await checkoutCustomer();
  const manager = await insertStaff(
    'sales_manager',
    'sales-analytics@example.test',
  );
  const productManager = await insertStaff(
    'product_manager',
    'analytics-pm@example.test',
  );
  const agent = await insertStaff(
    'support_agent',
    'analytics-support@example.test',
  );
  const authorization = `Bearer ${await tokenFor(manager)}`;
  const path = '/api/staff/sales-analytics';
  const range = { from: '2024-02-29', to: '2024-03-02' };
  const report = (query) =>
    server().get(path).set('Authorization', authorization).query(query);

  const discounted = await checkoutProduct('Analytics discounted product', {
    price: '20.06',
    discount_rate: '50',
  });
  const freeCost = await checkoutProduct(
    'Analytics explicit zero cost product',
    {
      price: '4.00',
    },
  );
  const lossProduct = await checkoutProduct('Analytics loss product', {
    price: '3.25',
  });
  await sql(
    'UPDATE public.products SET cost = CASE WHEN id = $1 THEN 0.00 ELSE 7.75 END WHERE id IN ($1, $2)',
    [freeCost, lossProduct],
  );

  await cartAdd(account, discounted, 2);
  await cartAdd(account, freeCost);
  const first = (
    await checkout(account, await reviewedCartFor(account)).expect(201)
  ).body;
  await waitForInvoiceEmail(first.invoiceId);
  const storedCosts = await sql(
    'SELECT unit_cost FROM public.order_items WHERE order_id = $1 ORDER BY id',
    [first.orderId],
  );
  assert.deepEqual(
    storedCosts.rows.map(({ unit_cost }) => unit_cost),
    ['5.02', '0.00'],
  );

  await cartAdd(account, lossProduct, 2);
  const second = (
    await checkout(account, await reviewedCartFor(account)).expect(201)
  ).body;
  await waitForInvoiceEmail(second.invoiceId);
  await sql(
    "UPDATE public.orders SET created_at = '2024-02-28T21:00:00Z' WHERE id = $1",
    [first.orderId],
  );
  await sql(
    "UPDATE public.orders SET created_at = '2024-03-02T20:59:59.999999Z', status = 'delivered' WHERE id = $1",
    [second.orderId],
  );
  await sql(
    'UPDATE public.products SET cost = 100.00, price = 130.00 WHERE id IN ($1, $2, $3)',
    [discounted, freeCost, lossProduct],
  );

  const returned = await one(
    `INSERT INTO public.return_requests (return_number, order_id, user_id, status, reason)
     VALUES ('ANALYTICS-RETURN', $1, $2, 'refunded', 'Test refund') RETURNING id`,
    [second.orderId, account.id],
  );
  await sql(
    `INSERT INTO public.refunds (return_request_id, order_id, payment_id, approved_by, amount, refunded_at)
     SELECT $1, $2, id, $3, 3.25, '2024-03-03T07:00:00Z' FROM public.payments WHERE order_id = $2`,
    [returned.id, second.orderId, manager],
  );

  // Omit unit_cost to reproduce legacy default zeroes, including on excluded orders.
  for (const [name, createdAt, status] of [
    ['before', '2024-02-28T20:59:59.999999Z', 'processing'],
    ['legacy', '2024-02-29T11:00:00Z', 'delivered'],
    ['cancelled', '2024-03-01T11:00:00Z', 'cancelled'],
    ['after', '2024-03-02T21:00:00Z', 'processing'],
  ]) {
    const row = await one(
      `INSERT INTO public.orders
         (order_number, user_id, subtotal, total_amount, delivery_recipient, delivery_address, status, created_at)
       VALUES ($1, $2, 42, 42, 'Sales test', 'Test address', $3, $4) RETURNING id`,
      [`ANALYTICS-${name}`, account.id, status, createdAt],
    );
    await sql(
      `INSERT INTO public.order_items
         (order_id, product_id, product_name, quantity, unit_list_price, unit_price_paid, line_total)
       VALUES ($1, $2, 'Historical product name', 1, 42, 42, 42)`,
      [row.id, freeCost],
    );
  }

  const firstDay = {
    date: range.from,
    revenue: '66.06',
    cost: '10.04',
    profit: '56.02',
  };
  const finalDay = {
    date: range.to,
    revenue: '6.50',
    cost: '15.50',
    profit: '-9.00',
  };
  const totals = { revenue: '72.56', cost: '25.54', profit: '47.02' };
  const summary = await report(range)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.deepEqual(summary.body, {
    ...range,
    totals,
    zeroCostLineCount: 2,
    days: [firstDay, finalDay],
  });
  const lossOnly = (await report({ from: range.to, to: range.to }).expect(200))
    .body;
  assert.deepEqual(lossOnly.days, [finalDay]);
  assert.equal(lossOnly.zeroCostLineCount, 0);
  assert.deepEqual(
    (await report({ from: '2024-03-01', to: '2024-03-01' }).expect(200)).body,
    {
      from: '2024-03-01',
      to: '2024-03-01',
      totals: { revenue: '0.00', cost: '0.00', profit: '0.00' },
      zeroCostLineCount: 0,
      days: [],
    },
  );

  for (const query of [
    { from: '2025-02-29', to: '2025-03-01' },
    { from: range.to, to: range.from },
    { from: '0000-01-01', to: range.to },
    { from: `${range.from}T00:00:00Z`, to: range.to },
    { from: [range.from, range.to], to: range.to },
    { from: range.from },
  ])
    await report(query).expect(400);

  await server().get(path).query(range).expect(401);
  for (const userId of [account.id, productManager, agent]) {
    await server()
      .get(path)
      .set('Authorization', `Bearer ${await tokenFor(userId)}`)
      .query(range)
      .expect(403);
  }
});

for (const role of ['anon', 'authenticated']) {
  void test(`${role} cannot read or change any table or use any sequence`, async () => {
    const tables = (
      await sql(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
      )
    ).rows.map((r) => r.tablename);
    const sequences = (
      await sql(
        "SELECT sequencename FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1",
      )
    ).rows.map((r) => r.sequencename);
    assert.ok(tables.length >= 23, 'every store table is checked');
    assert.ok(sequences.length > 0, 'identity sequences are checked');

    await sql(`SET ROLE ${role}`);
    try {
      for (const table of tables) {
        for (const statement of [
          `SELECT * FROM public.${table}`,
          `INSERT INTO public.${table} DEFAULT VALUES`,
          `DELETE FROM public.${table} WHERE false`,
        ]) {
          await assert.rejects(
            sql(statement),
            { code: '42501' },
            `${role}: ${statement}`,
          );
        }
      }
      for (const sequence of sequences) {
        await assert.rejects(
          sql(`SELECT nextval('public.${sequence}')`),
          { code: '42501' },
          `${role}: nextval(${sequence})`,
        );
      }
    } finally {
      await sql('RESET ROLE');
    }
  });
}

void test('row level security stays default-deny even for a role that is granted SELECT', async () => {
  const tables = (
    await sql(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'",
    )
  ).rows;
  assert.ok(
    tables.every((t) => t.relrowsecurity),
    'RLS is on everywhere',
  );

  await sql('BEGIN');
  try {
    for (const { relname } of tables) {
      await sql(`GRANT SELECT ON public.${relname} TO rally_test_reader`);
    }
    await sql('SET LOCAL ROLE rally_test_reader');
    for (const { relname } of tables) {
      assert.equal(
        (await sql(`SELECT * FROM public.${relname}`)).rowCount,
        0,
        relname,
      );
    }
  } finally {
    await sql('ROLLBACK');
  }
});

void test('search indexes live with pg_trgm in extensions and serve ILIKE', async () => {
  const query =
    "SELECT id FROM public.products WHERE is_active AND (name ILIKE '%racer%' OR description ILIKE '%socks%') ORDER BY id";
  const expected = (await sql(query)).rows;
  assert.equal(expected.length, 2);

  // The migration moves an earlier pg_trgm out of public and can run twice.
  await sql('ALTER EXTENSION pg_trgm SET SCHEMA public');
  const migration = await readFile(
    new URL(SEARCH_MIGRATION, migrationDir),
    'utf8',
  );
  await sql(migration);
  await sql(migration);
  assert.deepEqual((await sql(query)).rows, expected);
  const location = await one(
    "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'",
  );
  assert.equal(location.nspname, 'extensions');

  // Only the ILIKE part: with is_active in the query the planner may pick the
  // (is_active, popularity) index instead, which says nothing about the trigram ones.
  const ilike =
    "SELECT id FROM public.products WHERE name ILIKE '%racer%' OR description ILIKE '%socks%'";
  await sql('BEGIN');
  try {
    await sql('SET LOCAL enable_seqscan = off');
    await sql('SET LOCAL enable_indexscan = off');
    const plan = JSON.stringify(
      (await sql(`EXPLAIN (FORMAT JSON) ${ilike}`)).rows,
    );
    assert.match(plan, /products_name_trgm_idx/);
    assert.match(plan, /products_description_trgm_idx/);
  } finally {
    await sql('ROLLBACK');
  }
});

// SCRUM-34. Delivery list and status changes on the real tables. To control every row, most of
// these tests insert the order, its items and one delivery row per item themselves, as the order
// contract describes them. The last one starts from a real checkout.
async function insertStaff(role, email) {
  const id = randomUUID();
  await sql('INSERT INTO auth.users (id) VALUES ($1)', [id]);
  await sql(
    `INSERT INTO public.profiles (id, email, full_name, role)
     VALUES ($1, $2, $3, $4)`,
    [id, email, `Test ${role}`, role],
  );
  return id;
}

async function insertOrderWithDeliveries(number, productNames) {
  const { id: orderId } = await one(
    `INSERT INTO public.orders
       (order_number, user_id, subtotal, total_amount, delivery_recipient, delivery_address)
     VALUES ($1, $2, 140, 140, 'Database Test', 'Test address 308')
     RETURNING id`,
    [number, customer.id],
  );
  const deliveries = [];
  for (const [index, name] of productNames.entries()) {
    const { id: itemId } = await one(
      `INSERT INTO public.order_items
         (order_id, product_id, product_name, quantity, unit_list_price, unit_price_paid, line_total)
       VALUES ($1, $2, $3, 1, 70, 70, 70) RETURNING id`,
      [orderId, ids[name], name],
    );
    const { id } = await one(
      `INSERT INTO public.deliveries
         (delivery_number, order_id, order_item_id, customer_id, product_id, quantity,
          total_price, delivery_address)
       VALUES ($1, $2, $3, $4, $5, 1, 70, 'Test address 308') RETURNING id`,
      [`${number}-D${index + 1}`, orderId, itemId, customer.id, ids[name]],
    );
    deliveries.push(id);
  }
  return { orderId, deliveries };
}

void test('a product manager lists deliveries and moves them forward; the order follows its rows', async () => {
  const manager = await insertStaff('product_manager', 'pm-db@example.invalid');
  const auth = `Bearer ${await tokenFor(manager)}`;
  const { orderId, deliveries } = await insertOrderWithDeliveries('DB-DLV-1', [
    'Road Racer',
    'Trail Runner',
  ]);
  const patch = (id, status) =>
    server()
      .patch(`/api/staff/deliveries/${id}`)
      .set('Authorization', auth)
      .send({ status });
  const orderRow = () =>
    one(
      'SELECT status, delivered_at, updated_at FROM public.orders WHERE id = $1',
      [orderId],
    );

  // Customers are refused; the manager sees both rows with order number and product name.
  await server()
    .get('/api/staff/deliveries')
    .set('Authorization', `Bearer ${await tokenFor(customer.id)}`)
    .expect(403);
  const list = await server()
    .get('/api/staff/deliveries?status=processing')
    .set('Authorization', auth)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  const mine = list.body.filter((row) => row.orderNumber === 'DB-DLV-1');
  assert.deepEqual(
    mine.map((row) => [row.productName, row.status, row.totalPrice]),
    [
      ['Road Racer', 'processing', 70],
      ['Trail Runner', 'processing', 70],
    ],
  );
  assert.deepEqual(mine.map((row) => row.invoice), [null, null]);

  const before = await orderRow();
  await patch(deliveries[0], 'in_transit').expect(200);
  assert.equal((await orderRow()).status, 'processing');
  assert.ok((await orderRow()).updated_at > before.updated_at);

  await patch(deliveries[0], 'processing').expect(409);
  await patch(deliveries[0], 'in_transit').expect(409);
  await patch(deliveries[0], 'cancelled').expect(409);
  await patch(deliveries[1], 'shipped').expect(400);
  await patch(999999, 'delivered').expect(404);

  await patch(deliveries[1], 'in_transit').expect(200);
  assert.equal((await orderRow()).status, 'in_transit');

  const first = await patch(deliveries[0], 'delivered').expect(200);
  assert.equal(first.body.delivery.isCompleted, true);
  const row = await one('SELECT * FROM public.deliveries WHERE id = $1', [
    deliveries[0],
  ]);
  assert.equal(row.is_completed, true);
  assert.ok(row.delivered_at instanceof Date);
  const half = await orderRow();
  assert.equal(half.status, 'in_transit');
  assert.equal(half.delivered_at, null);

  const last = await patch(deliveries[1], 'delivered').expect(200);
  assert.equal(last.body.order.status, 'delivered');
  const done = await orderRow();
  assert.equal(done.status, 'delivered');
  assert.ok(done.delivered_at instanceof Date);
});

void test('two managers changing the same delivery at once: exactly one succeeds, the other gets 409', async () => {
  const manager = await insertStaff(
    'product_manager',
    'pm-db-2@example.invalid',
  );
  const other = await insertStaff('product_manager', 'pm-db-3@example.invalid');
  const { orderId, deliveries } = await insertOrderWithDeliveries('DB-DLV-2', [
    'Road Racer',
  ]);
  const patch = async (who, status) =>
    server()
      .patch(`/api/staff/deliveries/${deliveries[0]}`)
      .set('Authorization', `Bearer ${await tokenFor(who)}`)
      .send({ status });

  for (const status of ['in_transit', 'delivered']) {
    const results = await Promise.all([
      patch(manager, status),
      patch(other, status),
      patch(manager, status),
    ]);
    const codes = results.map((res) => res.status).sort((a, b) => a - b);
    assert.deepEqual(codes, [200, 409, 409], `simultaneous ${status}`);
  }
  const row = await one(
    'SELECT status, is_completed FROM public.deliveries WHERE id = $1',
    [deliveries[0]],
  );
  assert.deepEqual(row, { status: 'delivered', is_completed: true });
  assert.equal(
    (await one('SELECT status FROM public.orders WHERE id = $1', [orderId]))
      .status,
    'delivered',
  );
});

void test('delivering the two items of one order at the same time still delivers the order', async () => {
  const manager = await insertStaff(
    'product_manager',
    'pm-db-4@example.invalid',
  );
  const auth = `Bearer ${await tokenFor(manager)}`;
  // Many rounds, because the bug this guards against (both requests read the other item as not
  // yet delivered) only shows when the two transactions overlap.
  for (let round = 0; round < 8; round += 1) {
    const { orderId, deliveries } = await insertOrderWithDeliveries(
      `DB-DLV-3-${round}`,
      ['Road Racer', 'Trail Runner'],
    );
    const responses = await Promise.all(
      deliveries.map((id) =>
        server()
          .patch(`/api/staff/deliveries/${id}`)
          .set('Authorization', auth)
          .send({ status: 'delivered' }),
      ),
    );
    assert.deepEqual(
      responses.map((res) => res.status),
      [200, 200],
    );
    const order = await one(
      'SELECT status, delivered_at FROM public.orders WHERE id = $1',
      [orderId],
    );
    assert.equal(order.status, 'delivered', `round ${round}`);
    assert.ok(order.delivered_at instanceof Date);
  }
});

void test('the deliveries of a real two-item checkout are listed and the order stays open until the last is delivered', async () => {
  const manager = await insertStaff(
    'product_manager',
    'pm-db-5@example.invalid',
  );
  const auth = `Bearer ${await tokenFor(manager)}`;
  const account = await checkoutCustomer();
  const first = await checkoutProduct('Checkout delivery first product');
  const second = await checkoutProduct('Checkout delivery second product', {
    price: '30.00',
  });
  await cartAdd(account, first, 2);
  await cartAdd(account, second);
  const { body: placed } = await checkout(
    account,
    await reviewedCartFor(account),
  ).expect(201);
  await waitForInvoiceEmail(placed.invoiceId);

  const listed = async () => {
    const { body } = await server()
      .get('/api/staff/deliveries')
      .set('Authorization', auth)
      .expect(200);
    return body.filter((row) => row.orderNumber === placed.orderNumber);
  };
  const orderRow = () =>
    one('SELECT status, delivered_at FROM public.orders WHERE id = $1', [
      placed.orderId,
    ]);

  const rows = await listed();
  assert.deepEqual(
    rows.map((row) => [
      row.productName,
      row.quantity,
      row.totalPrice,
      row.status,
      row.isCompleted,
      row.deliveredAt,
    ]),
    [
      ['Checkout delivery first product', 2, 40, 'processing', false, null],
      ['Checkout delivery second product', 1, 30, 'processing', false, null],
    ],
  );
  for (const row of rows) {
    assert.equal(String(row.orderId), placed.orderId);
    assert.equal(row.customerId, account.id);
    assert.equal(row.deliveryAddress, checkoutInput.deliveryAddress);
  }
  assert.deepEqual(await orderRow(), {
    status: 'processing',
    delivered_at: null,
  });

  // The order takes the status of its least advanced delivery.
  const [firstId, secondId] = rows.map((row) => row.id);
  for (const [id, status, orderStatus] of [
    [firstId, 'in_transit', 'processing'],
    [secondId, 'in_transit', 'in_transit'],
    [firstId, 'delivered', 'in_transit'],
    [secondId, 'delivered', 'delivered'],
  ]) {
    const step = `delivery ${id} to ${status}`;
    const { body } = await server()
      .patch(`/api/staff/deliveries/${id}`)
      .set('Authorization', auth)
      .send({ status })
      .expect(200);
    assert.equal(body.delivery.status, status, step);
    assert.equal(body.order.status, orderStatus, step);
    const order = await orderRow();
    assert.equal(order.status, orderStatus, step);
    if (orderStatus === 'delivered') {
      assert.ok(order.delivered_at instanceof Date, step);
      assert.equal(body.order.deliveredAt, order.delivered_at.toISOString());
      assert.equal(body.delivery.deliveredAt, body.order.deliveredAt);
    } else {
      assert.equal(order.delivered_at, null, step);
      assert.equal(body.order.deliveredAt, null, step);
    }
  }

  assert.deepEqual(
    (await listed()).map((row) => [
      row.status,
      row.isCompleted,
      row.deliveredAt !== null,
    ]),
    [
      ['delivered', true, true],
      ['delivered', true, true],
    ],
  );
  const history = await server()
    .get('/api/me/orders')
    .set('Authorization', account.authorization)
    .expect(200);
  assert.equal(history.body[0].orderNumber, placed.orderNumber);
  assert.equal(history.body[0].status, 'delivered');
  assert.equal(String(history.body[0].invoiceId), String(placed.invoiceId));
});

void test('GET /api/me/orders returns only the customer’s own orders, newest first (SCRUM-27)', async () => {
  const firstCustomer = await checkoutCustomer();
  const secondCustomer = await checkoutCustomer();
  const product = await checkoutProduct('Order history product', {
    discount_rate: '12.50',
  });

  const empty = await server()
    .get('/api/me/orders')
    .set('Authorization', secondCustomer.authorization)
    .expect(200);
  assert.deepEqual(empty.body, []);

  await cartAdd(firstCustomer, product, 1);
  const { body: older } = await checkout(
    firstCustomer,
    await reviewedCartFor(firstCustomer),
  ).expect(201);
  await waitForInvoiceEmail(older.invoiceId);

  await sql(
    'UPDATE public.products SET price = $1, discount_rate = $2 WHERE id = $3',
    ['30.00', '0.00', product],
  );
  await cartAdd(firstCustomer, product, 2);
  const { body: newer } = await checkout(
    firstCustomer,
    await reviewedCartFor(firstCustomer),
  ).expect(201);
  await waitForInvoiceEmail(newer.invoiceId);

  const firstList = await server()
    .get('/api/me/orders')
    .set('Authorization', firstCustomer.authorization)
    .expect(200);
  assert.deepEqual(
    firstList.body.map((row) => row.orderNumber),
    [newer.orderNumber, older.orderNumber],
  );
  assert.equal(firstList.body[0].items[0].quantity, 2);
  assert.equal(firstList.body[0].items[0].model, 'MODEL-Order history product');
  assert.deepEqual(
    firstList.body.map(({ items }) => {
      const { unitListPrice, discountRate, unitPricePaid, lineTotal } =
        items[0];
      return { unitListPrice, discountRate, unitPricePaid, lineTotal };
    }),
    [
      { unitListPrice: 30, discountRate: 0, unitPricePaid: 30, lineTotal: 60 },
      {
        unitListPrice: 20,
        discountRate: 12.5,
        unitPricePaid: 17.5,
        lineTotal: 17.5,
      },
    ],
  );

  const secondList = await server()
    .get('/api/me/orders')
    .set('Authorization', secondCustomer.authorization)
    .expect(200);
  assert.deepEqual(secondList.body, []);
});

const submitReview = (account, orderItemId, rating, comment) =>
  server()
    .post('/api/me/reviews')
    .set('Authorization', account.authorization)
    .send({ orderItemId, rating, comment });

const moderateReview = (authorization, id, status) =>
  server()
    .patch(`/api/staff/reviews/${id}`)
    .set('Authorization', authorization)
    .send({ status });

const orderHistory = async (account) =>
  (
    await server()
      .get('/api/me/orders')
      .set('Authorization', account.authorization)
      .expect(200)
  ).body;

async function purchaseReviewItems(account, productIds) {
  for (const productId of productIds) await cartAdd(account, productId);
  const { body: order } = await checkout(
    account,
    await reviewedCartFor(account),
  ).expect(201);
  await waitForInvoiceEmail(order.invoiceId);
  return {
    order,
    deliveries: await prisma.delivery.findMany({
      where: { orderId: BigInt(order.orderId) },
    }),
  };
}

async function deliverReviewItem(authorization, deliveryId) {
  for (const status of ['in_transit', 'delivered']) {
    await server()
      .patch(`/api/staff/deliveries/${deliveryId}`)
      .set('Authorization', authorization)
      .send({ status })
      .expect(200);
  }
}

void test('reviews use the purchased line and its delivery; ratings publish before comments', async () => {
  const buyer = await checkoutCustomer();
  const stranger = await checkoutCustomer();
  const manager = await insertStaff(
    'product_manager',
    'review-manager@example.invalid',
  );
  const managerAuth = `Bearer ${await tokenFor(manager)}`;
  const sales = await insertStaff(
    'sales_manager',
    'review-sales@example.invalid',
  );
  const salesAuth = `Bearer ${await tokenFor(sales)}`;
  const product = await checkoutProduct('Review flow product');
  const otherProduct = await checkoutProduct('Not delivered yet product');
  const purchase = await purchaseReviewItems(buyer, [product, otherProduct]);
  const delivery = purchase.deliveries.find(
    (row) => String(row.productId) === product,
  );
  const orderItemId = String(delivery.orderItemId);
  const undeliveredItemId = String(
    purchase.deliveries.find((row) => String(row.productId) === otherProduct)
      .orderItemId,
  );
  const detail = async () =>
    (await server().get(`/api/products/${product}`).expect(200)).body;

  await server()
    .post('/api/me/reviews')
    .send({ orderItemId, rating: 4 })
    .expect(401);
  await submitReview(stranger, orderItemId, 4).expect(404);
  await submitReview(buyer, orderItemId, 4).expect(409);
  await deliverReviewItem(managerAuth, delivery.id);

  // An inconsistent link inserted outside the app must never appear as the buyer's review.
  const mislinked = await prisma.review.create({
    data: {
      orderItemId: BigInt(orderItemId),
      productId: BigInt(product),
      userId: stranger.id,
      rating: 1,
    },
  });
  const [history] = await orderHistory(buyer);
  assert.equal(history.status, 'processing');
  const deliveredLine = history.items.find(
    (line) => String(line.id) === orderItemId,
  );
  assert.equal(deliveredLine.delivered, true);
  assert.equal(deliveredLine.review, null);
  await prisma.review.delete({ where: { id: mislinked.id } });
  assert.equal(
    history.items.find((line) => String(line.id) === undeliveredItemId)
      .delivered,
    false,
  );
  await submitReview(buyer, undeliveredItemId, 4, 'Too early.').expect(409);
  assert.equal(
    await prisma.review.count({
      where: { orderItemId: BigInt(undeliveredItemId) },
    }),
    0,
  );
  const undeliveredProduct = await server()
    .get(`/api/products/${otherProduct}`)
    .expect(200);
  assert.equal(undeliveredProduct.body.reviews, 0);
  await submitReview(buyer, orderItemId, 6).expect(400);
  await submitReview(buyer, '9223372036854775808', 4).expect(400);
  await submitReview(buyer, orderItemId, 4, '   ').expect(400);
  await submitReview(buyer, orderItemId, 4, 'x'.repeat(2001)).expect(400);

  const { body: rating } = await submitReview(buyer, orderItemId, 4).expect(
    201,
  );
  assert.equal(rating.commentStatus, null);
  const initialDetail = await detail();
  assert.equal(initialDetail.rating, 4);
  assert.equal(initialDetail.reviews, 1);
  assert.deepEqual(initialDetail.comments, []);
  await submitReview(buyer, orderItemId, 4).expect(409);
  const historyReview = async () =>
    (await orderHistory(buyer))[0].items.find(
      (line) => String(line.id) === orderItemId,
    ).review;
  assert.deepEqual(await historyReview(), {
    rating: 4,
    hasComment: false,
    commentStatus: null,
  });

  // An imported comment can have no display status while still occupying the one comment slot.
  await sql('UPDATE public.reviews SET comment = $1 WHERE id = $2', [
    'Legacy text',
    rating.id,
  ]);
  assert.deepEqual(await historyReview(), {
    rating: 4,
    hasComment: true,
    commentStatus: null,
  });
  await submitReview(buyer, orderItemId, 4, 'Second text.').expect(409);
  await sql('UPDATE public.reviews SET comment = NULL WHERE id = $1', [
    rating.id,
  ]);

  const { body: comment } = await submitReview(
    buyer,
    orderItemId,
    4,
    '  Runs well.  ',
  ).expect(201);
  assert.equal(comment.id, rating.id);
  assert.equal(comment.commentStatus, 'pending');
  assert.deepEqual((await detail()).comments, []);
  assert.deepEqual(await historyReview(), {
    rating: 4,
    hasComment: true,
    commentStatus: 'pending',
  });

  await server().get('/api/staff/reviews?status=pending').expect(401);
  await server()
    .get('/api/staff/reviews?status=pending')
    .set('Authorization', buyer.authorization)
    .expect(403);
  await server()
    .get('/api/staff/reviews?status=pending')
    .set('Authorization', salesAuth)
    .expect(403);
  await moderateReview(buyer.authorization, comment.id, 'approved').expect(403);
  await moderateReview(salesAuth, comment.id, 'approved').expect(403);
  const { body: pending } = await server()
    .get('/api/staff/reviews?status=pending')
    .set('Authorization', managerAuth)
    .expect(200);
  assert.equal(
    pending.find((entry) => entry.id === comment.id).comment,
    'Runs well.',
  );

  await moderateReview(managerAuth, comment.id, 'approved').expect(200);
  await moderateReview(managerAuth, comment.id, 'rejected').expect(409);
  const audited = await prisma.review.findUnique({
    where: {
      userId_productId: { userId: buyer.id, productId: BigInt(product) },
    },
  });
  assert.equal(audited.moderatedBy, manager);
  assert.ok(audited.moderatedAt instanceof Date);
  const published = await detail();
  assert.equal(published.rating, 4);
  assert.equal(published.reviews, 1);
  assert.deepEqual(
    published.comments.map((entry) => entry.comment),
    ['Runs well.'],
  );
});

void test('a customer gets one rating per product across repeat deliveries and concurrent writes preserve totals', async () => {
  const buyer = await checkoutCustomer();
  const secondBuyer = await checkoutCustomer();
  const manager = await insertStaff(
    'product_manager',
    'review-concurrency@example.invalid',
  );
  const managerAuth = `Bearer ${await tokenFor(manager)}`;
  const product = await checkoutProduct('Repeated purchase review product');
  const purchases = [
    await purchaseReviewItems(buyer, [product]),
    await purchaseReviewItems(buyer, [product]),
  ];
  const itemIds = [];
  for (const {
    deliveries: [delivery],
  } of purchases) {
    await deliverReviewItem(managerAuth, delivery.id);
    itemIds.push(String(delivery.orderItemId));
  }

  const { body: firstRating } = await submitReview(buyer, itemIds[0], 4).expect(
    201,
  );
  // Both delivered orders show the existing product rating so My orders does not offer a second rating.
  const linesAfterRating = (await orderHistory(buyer)).flatMap((order) =>
    order.items.filter((line) => String(line.productId) === product),
  );
  assert.equal(linesAfterRating.length, 2);
  for (const line of linesAfterRating) {
    assert.deepEqual(line.review, {
      rating: 4,
      hasComment: false,
      commentStatus: null,
    });
  }

  // A second delivery of the same product cannot create another rating or change the score.
  await submitReview(buyer, itemIds[1], 5).expect(409);
  await submitReview(buyer, itemIds[1], 4).expect(409);
  await submitReview(buyer, itemIds[1], 5, 'Trying to change rating.').expect(
    409,
  );

  // The customer can still attach one written comment to the existing rating from the later delivery.
  const { body: deferredComment } = await submitReview(
    buyer,
    itemIds[1],
    4,
    'Keep this comment hidden.',
  ).expect(201);
  assert.equal(deferredComment.id, firstRating.id);
  assert.equal(deferredComment.commentStatus, 'pending');
  await submitReview(buyer, itemIds[0], 4, 'Second comment.').expect(409);

  const linesAfterComment = (await orderHistory(buyer)).flatMap((order) =>
    order.items.filter((line) => String(line.productId) === product),
  );
  for (const line of linesAfterComment) {
    assert.deepEqual(line.review, {
      rating: 4,
      hasComment: true,
      commentStatus: 'pending',
    });
  }

  const { body: detail } = await server()
    .get(`/api/products/${product}`)
    .expect(200);
  assert.equal(detail.reviews, 1);
  assert.equal(detail.rating, 4);

  const rejected = await moderateReview(
    managerAuth,
    deferredComment.id,
    'rejected',
  ).expect(200);
  assert.equal(rejected.body.status, 'rejected');
  const { body: afterRejection } = await server()
    .get(`/api/products/${product}`)
    .expect(200);
  assert.deepEqual(afterRejection.comments, []);
  assert.equal(afterRejection.rating, 4);
  assert.equal(afterRejection.reviews, 1);

  // Database enforces one review per (user_id, product_id).
  await assert.rejects(
    () =>
      sql(
        `INSERT INTO public.reviews (product_id, user_id, rating) VALUES ($1, $2, 5)`,
        [product, buyer.id],
      ),
    (error) => error?.code === '23505',
  );

  // Concurrent writes: one customer across two delivered purchases still gets one rating,
  // while another customer's concurrent rating is preserved in the product aggregate.
  const concurrentProduct = await checkoutProduct(
    'Concurrent purchase review product',
  );
  const concurrentPurchases = [
    await purchaseReviewItems(buyer, [concurrentProduct]),
    await purchaseReviewItems(buyer, [concurrentProduct]),
    await purchaseReviewItems(secondBuyer, [concurrentProduct]),
  ];
  const concurrentItemIds = [];
  for (const {
    deliveries: [delivery],
  } of concurrentPurchases) {
    await deliverReviewItem(managerAuth, delivery.id);
    concurrentItemIds.push(String(delivery.orderItemId));
  }

  const results = await Promise.all([
    submitReview(buyer, concurrentItemIds[0], 2, 'First concurrent.'),
    submitReview(buyer, concurrentItemIds[1], 3),
    submitReview(secondBuyer, concurrentItemIds[2], 5),
  ]);
  assert.deepEqual(
    results.map((result) => result.status).sort((left, right) => left - right),
    [201, 201, 409],
  );
  const { body: concurrentDetail } = await server()
    .get(`/api/products/${concurrentProduct}`)
    .expect(200);
  const stored = await prisma.review.findMany({
    where: { productId: BigInt(concurrentProduct) },
  });
  assert.equal(stored.length, 2);
  assert.equal(concurrentDetail.reviews, 2);
  assert.equal(
    concurrentDetail.rating,
    (stored[0].rating + stored[1].rating) / 2,
  );
});

void test('a deferred comment appears among recent comments as soon as it is approved', async () => {
  const buyer = await checkoutCustomer();
  const manager = await insertStaff(
    'product_manager',
    'review-publication@example.invalid',
  );
  const managerAuth = `Bearer ${await tokenFor(manager)}`;
  const product = await checkoutProduct('Review publication product');
  const {
    deliveries: [delivery],
  } = await purchaseReviewItems(buyer, [product]);
  await deliverReviewItem(managerAuth, delivery.id);
  const orderItemId = String(delivery.orderItemId);
  const { body: rating } = await submitReview(buyer, orderItemId, 4).expect(
    201,
  );

  await sql(
    "UPDATE public.reviews SET created_at = '2026-10-01T00:00:00Z' WHERE id = $1",
    [rating.id],
  );
  for (let n = 1; n <= 20; n++) {
    const reviewerId = await insertStaff(
      'customer',
      `review-earlier-${n}@example.invalid`,
    );
    await sql(
      `INSERT INTO public.reviews
         (product_id, user_id, rating, comment, comment_status, moderated_by, moderated_at, created_at)
       VALUES ($1, $2, 5, $3, 'approved', $4, now() - interval '1 day', now() - interval '2 days')`,
      [product, reviewerId, `Earlier comment ${n}`, manager],
    );
  }

  const detail = async () =>
    (await server().get(`/api/products/${product}`).expect(200)).body;
  const text = 'This comment was added to an older rating.';
  await submitReview(buyer, orderItemId, 4, text).expect(201);
  const pending = await detail();
  assert.equal(pending.comments.length, 20);
  assert.ok(!pending.comments.some((comment) => comment.comment === text));

  const decisions = await Promise.all([
    moderateReview(managerAuth, rating.id, 'approved'),
    moderateReview(managerAuth, rating.id, 'approved'),
  ]);
  assert.deepEqual(
    decisions.map((response) => response.status).sort((a, b) => a - b),
    [200, 409],
  );
  const published = await detail();
  assert.equal(published.comments.length, 20);
  assert.equal(published.comments[0].comment, text);
  assert.equal(published.comments[0].createdAt, '2026-10-01T00:00:00.000Z');
  assert.ok(
    new Date(published.comments[0].publishedAt) >
      new Date(published.comments[1].publishedAt),
  );
});

// SCRUM-47 and SCRUM-49. Live support. Guests share one address here, so these
// tests create at most five guest requests (the hourly limit).
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

async function supportUser(role = 'customer') {
  const id = await insertStaff(role, `${randomUUID()}@example.invalid`);
  return { id, authorization: `Bearer ${await tokenFor(id)}` };
}

/** A request with the session or the support token of `who`. */
function support(method, path, who, body) {
  const req = server()[method](`/api/${path}`);
  if (who.authorization) req.set('Authorization', who.authorization);
  if (who.token) req.set('X-Support-Token', who.token);
  // `then` sends the request now, so several can be in flight together.
  return (body ? req.send(body) : req).then((response) => response);
}

const supportCreate = (who, message = 'I need help') =>
  support('post', 'support/conversations', who, { message });
const supportRead = (who, id) =>
  support('get', `support/conversations/${id}`, who);
const supportReply = (who, id, message = 'More details') =>
  support('post', `support/conversations/${id}/messages`, who, { message });
const supportClose = (who, id) =>
  support('post', `support/conversations/${id}/close`, who);
const agentDoes = (agent, action, id, body) =>
  support('post', `staff/support/conversations/${id}/${action}`, agent, body);

async function openRequest(who) {
  const res = await supportCreate(who);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.conversation.id;
}

async function solvedRequest(who, agent, id) {
  assert.equal((await agentDoes(agent, 'claim', id)).status, 200);
  assert.equal((await agentDoes(agent, 'resolve', id)).status, 200);
}

const supportRow = (id) =>
  one('SELECT * FROM public.support_conversations WHERE id = $1', [id]);

const supportEvents = async (id) =>
  (
    await sql(
      `SELECT from_status, to_status, actor_type, actor_id
       FROM public.support_conversation_events
       WHERE conversation_id = $1 ORDER BY id`,
      [id],
    )
  ).rows;

const messageCount = async (id) =>
  Number(
    (
      await one(
        'SELECT count(*) FROM public.support_messages WHERE conversation_id = $1',
        [id],
      )
    ).count,
  );

/** Every change starts where the one before it ended, and the row agrees. */
async function assertHistoryIsAChain(id) {
  const events = await supportEvents(id);
  events.forEach((event, index) => {
    assert.equal(
      event.from_status,
      index === 0 ? null : events[index - 1].to_status,
      JSON.stringify(events),
    );
  });
  assert.equal((await supportRow(id)).status, events.at(-1).to_status);
}

const resolvedAgo = (id, ms) =>
  sql(
    'UPDATE public.support_conversations SET resolved_at = $2 WHERE id = $1',
    [id, new Date(Date.now() - ms)],
  );

/**
 * Makes requests really overlap: holds a row lock on its own connection, sends
 * the requests, waits until at least two of them are queued behind a lock in
 * PostgreSQL, and only then lets go.
 */
async function whileRowIsLocked(table, id, send, minWaiting = 2) {
  const holder = new Client({ connectionString });
  await holder.connect();
  try {
    await holder.query('BEGIN');
    await holder.query(
      `SELECT 1 FROM public.${table} WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const pending = send();
    let waiting = 0;
    for (let tries = 0; waiting < minWaiting && tries < 300; tries++) {
      await delay(10);
      waiting = Number(
        (
          await one(
            `SELECT count(*) FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          )
        ).count,
      );
    }
    await holder.query('COMMIT');
    assert.ok(
      waiting >= minWaiting,
      `${minWaiting} requests were waiting for a lock (saw ${waiting})`,
    );
    return await Promise.all(pending);
  } finally {
    await holder.end();
  }
}

const statuses = (responses) =>
  responses.map((response) => response.status).sort((a, b) => a - b);

void test('deleting a customer deletes their support requests', async () => {
  const customer = await supportUser();
  const id = await openRequest(customer);
  await sql('DELETE FROM auth.users WHERE id = $1', [customer.id]);
  const { count } = await one(
    'SELECT count(*) FROM public.support_conversations WHERE id = $1',
    [id],
  );
  assert.equal(count, '0');
});

void test('two agents claiming the same support request at once: exactly one wins', async () => {
  const customer = await supportUser();
  const sam = await supportUser('support_agent');
  const kim = await supportUser('support_agent');
  const id = await openRequest(customer);

  const answers = await whileRowIsLocked('support_conversations', id, () => [
    agentDoes(sam, 'claim', id),
    agentDoes(kim, 'claim', id),
  ]);

  assert.deepEqual(statuses(answers), [200, 409]);
  const winner = answers[0].status === 200 ? sam : kim;
  const loser = answers.find((response) => response.status === 409);
  assert.equal(loser.body.message, 'Already taken');
  const row = await supportRow(id);
  assert.equal(row.status, 'active');
  assert.equal(row.assigned_agent_id, winner.id);
  assert.deepEqual((await supportEvents(id)).slice(1), [
    {
      from_status: 'waiting',
      to_status: 'active',
      actor_type: 'agent',
      actor_id: winner.id,
    },
  ]);

  // And without help from a lock, over and over.
  for (let round = 0; round < 10; round++) {
    assert.equal((await agentDoes(winner, 'release', id)).status, 200);
    const race = await Promise.all([
      agentDoes(sam, 'claim', id),
      agentDoes(kim, 'claim', id),
    ]);
    assert.deepEqual(statuses(race), [200, 409], `round ${round}`);
    const holder = race[0].status === 200 ? sam : kim;
    assert.equal((await supportRow(id)).assigned_agent_id, holder.id);
    winner.id = holder.id;
    winner.authorization = holder.authorization;
  }
  await assertHistoryIsAChain(id);
  assert.equal((await supportEvents(id)).length, 22);
});

void test('a guest request stores only the token hash, the context message and one event', async () => {
  const created = await support(
    'post',
    'support/conversations',
    {},
    {
      message: 'My racket arrived broken',
      name: 'Database Guest',
      email: 'DB.Guest@Example.invalid',
      rallyTranscript: [{ role: 'user', content: 'Can a person help?' }],
    },
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id } = created.body.conversation;
  const token = created.body.guestToken;

  const row = await supportRow(id);
  assert.equal(
    row.guest_token,
    createHash('sha256').update(token).digest('hex'),
  );
  assert.equal(row.guest_email, 'db.guest@example.invalid');
  assert.equal(row.customer_id, null);
  assert.equal(row.resolved_at, null);
  assert.ok(row.last_message_at instanceof Date);

  const read = await supportRead({ token }, id);
  assert.deepEqual(
    read.body.messages.map((message) => message.senderType),
    ['context', 'guest'],
  );
  assert.equal(read.body.conversation.preview, 'My racket arrived broken');
  const list = await support('get', 'support/conversations', { token });
  assert.deepEqual(
    list.body.conversations.map((conversation) => conversation.id),
    [id],
  );
  assert.equal((await supportRead({ token: row.guest_token }, id)).status, 404);
  assert.deepEqual(await supportEvents(id), [
    {
      from_status: null,
      to_status: 'waiting',
      actor_type: 'guest',
      actor_id: null,
    },
  ]);

  await assert.rejects(
    sql(
      `INSERT INTO public.support_messages (conversation_id, sender_type, body)
       VALUES ($1, 'system', 'x')`,
      [id],
    ),
    { code: '23514' },
  );
  await assert.rejects(
    sql(
      `INSERT INTO public.support_conversation_events
         (conversation_id, to_status, actor_type) VALUES ($1, 'closed', 'robot')`,
      [id],
    ),
    { code: '23514' },
  );
  assert.ok(
    await one(
      "SELECT 1 FROM pg_indexes WHERE indexname = 'support_conversations_guest_email_idx'",
    ),
  );
});

void test('a reply within seven days reopens a solved request; after that it is closed', async () => {
  const customer = await supportUser();
  const agent = await supportUser('support_agent');
  const id = await openRequest(customer);
  await solvedRequest(customer, agent, id);
  assert.ok((await supportRow(id)).resolved_at instanceof Date);

  await resolvedAgo(id, SEVEN_DAYS - 60_000);
  const reopened = await supportReply(customer, id);
  assert.equal(reopened.status, 201, JSON.stringify(reopened.body));
  assert.equal(reopened.body.conversation.status, 'waiting');
  const waiting = await supportRow(id);
  assert.equal(waiting.assigned_agent_id, null);
  assert.equal(waiting.claimed_at, null);
  assert.equal(waiting.resolved_at, null);
  const queue = await support('get', 'staff/support/queue', agent);
  const entry = queue.body.waiting.find((row) => row.id === id);
  assert.equal(entry.isReopened, true);
  assert.equal(entry.lastHandledBy, 'Test support_agent');

  await solvedRequest(customer, agent, id);
  await resolvedAgo(id, SEVEN_DAYS + 1000);
  const before = await messageCount(id);
  const refused = await supportReply(customer, id);
  assert.equal(refused.status, 409);
  assert.equal(await messageCount(id), before);
  const closed = await supportRow(id);
  assert.equal(closed.status, 'closed');
  assert.equal(
    closed.closed_at.getTime(),
    closed.resolved_at.getTime() + SEVEN_DAYS,
  );
  assert.deepEqual((await supportEvents(id)).at(-1), {
    from_status: 'resolved',
    to_status: 'closed',
    actor_type: 'system',
    actor_id: null,
  });
  await assertHistoryIsAChain(id);
});

void test('listing closes only what is due, and reads at the same time close it once', async () => {
  const customer = await supportUser();
  const agent = await supportUser('support_agent');
  const old = await openRequest(customer);
  await solvedRequest(customer, agent, old);
  const recent = await openRequest(customer);
  await solvedRequest(customer, agent, recent);
  await resolvedAgo(old, SEVEN_DAYS + 1000);
  await resolvedAgo(recent, SEVEN_DAYS - 60_000);

  const answers = await whileRowIsLocked('support_conversations', old, () =>
    Array.from({ length: 5 }, () => supportRead(customer, old)),
  );

  assert.deepEqual(statuses(answers), [200, 200, 200, 200, 200]);
  assert.ok(answers.every((res) => res.body.conversation.status === 'closed'));
  const system = (await supportEvents(old)).filter(
    (event) => event.actor_type === 'system',
  );
  assert.equal(system.length, 1);

  await resolvedAgo(recent, SEVEN_DAYS + 1000);
  const list = await support('get', 'support/conversations', customer);
  assert.deepEqual(
    list.body.conversations.map((row) => [row.id, row.status]),
    [
      [recent, 'closed'],
      [old, 'closed'],
    ],
  );
  await assertHistoryIsAChain(recent);
});

void test('two guest replies to a solved request reopen it once and keep both messages', async () => {
  const agent = await supportUser('support_agent');
  const created = await support(
    'post',
    'support/conversations',
    {},
    { message: 'help', name: 'Guest', email: 'twice@example.invalid' },
  );
  const { id } = created.body.conversation;
  const guest = { token: created.body.guestToken };
  await solvedRequest(guest, agent, id);

  // Both read "resolved"; the second update finds nothing and starts over.
  const answers = await whileRowIsLocked('support_conversations', id, () => [
    supportReply(guest, id, 'first'),
    supportReply(guest, id, 'second'),
  ]);

  assert.deepEqual(statuses(answers), [201, 201]);
  assert.equal(await messageCount(id), 3);
  assert.equal(
    (await supportEvents(id)).filter(
      (event) => event.from_status === 'resolved',
    ).length,
    1,
  );
  await assertHistoryIsAChain(id);
});

void test('two new requests from one customer at once make one', async () => {
  const customer = await supportUser();

  const answers = await whileRowIsLocked('profiles', customer.id, () => [
    supportCreate(customer, 'first'),
    supportCreate(customer, 'second'),
  ]);

  assert.deepEqual(statuses(answers), [200, 201]);
  assert.equal(
    answers[0].body.conversation.id,
    answers[1].body.conversation.id,
  );
  const { count } = await one(
    'SELECT count(*) FROM public.support_conversations WHERE customer_id = $1',
    [customer.id],
  );
  assert.equal(count, '1');
});

void test('reopening and creating at once leave a customer one open request', async () => {
  const customer = await supportUser();
  const agent = await supportUser('support_agent');
  const id = await openRequest(customer);
  await solvedRequest(customer, agent, id);

  const [reply, create] = await whileRowIsLocked(
    'profiles',
    customer.id,
    () => [supportReply(customer, id), supportCreate(customer, 'new')],
  );

  // Whichever got the lock first, the other one gives way.
  const outcome = `${reply.status}/${create.status}`;
  assert.ok(['201/200', '409/201'].includes(outcome), outcome);
  const { count } = await one(
    `SELECT count(*) FROM public.support_conversations
     WHERE customer_id = $1 AND status IN ('waiting', 'active')`,
    [customer.id],
  );
  assert.equal(count, '1');
});

void test('cancelling while an agent claims, replies, releases or resolves keeps a true history', async () => {
  const agent = await supportUser('support_agent');
  for (const action of ['claim', 'messages', 'release', 'resolve']) {
    const customer = await supportUser();
    const id = await openRequest(customer);
    if (action !== 'claim') {
      assert.equal((await agentDoes(agent, 'claim', id)).status, 200);
    }
    const body = action === 'messages' ? { message: 'on it' } : undefined;

    const [staff, cancel] = await whileRowIsLocked(
      'support_conversations',
      id,
      () => [agentDoes(agent, action, id, body), supportClose(customer, id)],
    );

    // The customer's cancel always goes through, retried if need be.
    assert.equal(cancel.status, 200, `${action}: cancel`);
    assert.ok([200, 201, 409].includes(staff.status), `${action}: staff`);
    assert.equal((await supportRow(id)).status, 'closed', action);
    if (action === 'messages') {
      assert.equal(await messageCount(id), staff.status === 201 ? 2 : 1);
    }
    await assertHistoryIsAChain(id);
  }
});

void test('the queue and the live streams work on real rows', async () => {
  const first = await supportUser();
  const second = await supportUser();
  const agent = await supportUser('support_agent');
  const ahead = await openRequest(first);
  const behind = await openRequest(second);
  const position = async () =>
    (await supportRead(second, behind)).body.queuePosition;
  const start = await position();
  assert.equal((await supportRead(first, ahead)).body.queuePosition, start - 1);

  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${app.getHttpServer().address().port}/api`;
  const ticket = await support('post', 'support/stream-ticket', second, {
    conversationId: behind,
  });
  const abort = new AbortController();
  const stream = await fetch(
    `${base}/support/conversations/${behind}/stream?ticket=${ticket.body.ticket}`,
    { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]) },
  );
  assert.equal(stream.status, 200);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let received = '';
  const readUntil = async (text) => {
    while (!received.includes(text)) {
      const { value, done } = await reader.read();
      assert.ok(!done, `the stream ended before ${text}: ${received}`);
      received += value;
    }
  };
  try {
    await readUntil(`"queuePosition":${start},`);
    assert.equal((await agentDoes(agent, 'claim', ahead)).status, 200);
    await readUntil(`event: queue`);
    await readUntil(`"queuePosition":${start - 1}`);
    assert.equal((await agentDoes(agent, 'claim', behind)).status, 200);
    await readUntil('"status":"active"');
    await agentDoes(agent, 'messages', behind, { message: 'Hello there' });
    await readUntil('"body":"Hello there"');
    assert.ok(!received.includes('event: error'), received);
  } finally {
    abort.abort();
  }
});

// SCRUM-116. Guest emails, the private link, linking on sign-in and the history.
// Guest requests are inserted directly where possible: the API allows five new
// ones an hour from one address.
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

async function insertGuestRequest(email, name = 'Database Guest') {
  const token = randomBytes(32).toString('base64url');
  const { id } = await one(
    `INSERT INTO public.support_conversations
       (guest_token, guest_name, guest_email)
     VALUES ($1, $2, $3) RETURNING id`,
    [sha256(token), name, email],
  );
  await sql(
    `INSERT INTO public.support_conversation_events
       (conversation_id, to_status, actor_type) VALUES ($1, 'waiting', 'guest')`,
    [id],
  );
  return { id: Number(id), token };
}

const emailOf = async (user) =>
  (await one('SELECT email FROM public.profiles WHERE id = $1', [user.id]))
    .email;

const linkSignature = async (id) => {
  const { GuestLinks } = await import('../dist/support/support.link.js');
  return app.get(GuestLinks).sign(BigInt(id));
};
const openLink = async (id, who = {}) =>
  support('post', `support/conversations/${id}/link`, who, {
    token: await linkSignature(id),
  });
const linkAccount = (who, ...tokens) =>
  support('post', 'me/support/link', {
    authorization: who.authorization,
    token: tokens.join(','),
  });
const tokenRows = async (id) =>
  Number(
    (
      await one(
        'SELECT count(*) FROM public.support_guest_tokens WHERE conversation_id = $1',
        [id],
      )
    ).count,
  );
const linkedEvents = async (id) =>
  Number(
    (
      await one(
        `SELECT count(*) FROM public.support_conversation_events
         WHERE conversation_id = $1 AND note = 'Linked to your account'`,
        [id],
      )
    ).count,
  );
const emailsAbout = (id) =>
  supportEmails.filter((message) => message.subject.endsWith(`#${id}`));

void test('the emailed link gives a second token that real queries honour', async () => {
  const created = await support(
    'post',
    'support/conversations',
    {},
    { message: 'help', name: 'Guest', email: 'link@example.invalid' },
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id } = created.body.conversation;
  const first = { token: created.body.guestToken };
  assert.equal(emailsAbout(id).length, 1);
  assert.equal(emailsAbout(id)[0].subject, `We got your request #${id}`);
  assert.ok(emailsAbout(id)[0].text.includes(await linkSignature(id)));

  const opened = await openLink(id);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const second = { token: opened.body.guestToken };
  assert.equal(
    (
      await one(
        'SELECT token_hash FROM public.support_guest_tokens WHERE conversation_id = $1',
        [id],
      )
    ).token_hash,
    sha256(second.token),
  );
  for (const who of [first, second]) {
    assert.equal((await supportRead(who, id)).status, 200);
    const list = await support('get', 'support/conversations', who);
    assert.deepEqual(
      list.body.conversations.map((row) => row.id),
      [id],
    );
  }
  assert.equal((await supportReply(second, id)).status, 201);

  await assert.rejects(
    sql(
      `INSERT INTO public.support_guest_tokens (conversation_id, token_hash)
       VALUES ($1, $2)`,
      [id, sha256(second.token)],
    ),
    { code: '23505' },
  );

  // Closed 30 days ago or more recently: it opens; any longer ago: it does not.
  await supportClose(first, id);
  const closedAgo = (ms) =>
    sql(
      'UPDATE public.support_conversations SET closed_at = $2 WHERE id = $1',
      [id, new Date(Date.now() - ms)],
    );
  await closedAgo(30 * 24 * 60 * 60 * 1000 - 60_000);
  assert.equal((await openLink(id)).status, 200);
  await closedAgo(30 * 24 * 60 * 60 * 1000 + 1000);
  assert.equal((await openLink(id)).status, 410);

  await sql('DELETE FROM public.support_conversations WHERE id = $1', [id]);
  assert.equal(await tokenRows(id), 0);
});

void test('two agent replies at once send the guest one email', async () => {
  const agent = await supportUser('support_agent');
  const guest = await insertGuestRequest('replies@example.invalid');
  assert.equal((await agentDoes(agent, 'claim', guest.id)).status, 200);

  const answers = await whileRowIsLocked(
    'support_conversations',
    guest.id,
    () => [
      agentDoes(agent, 'messages', guest.id, { message: 'one' }),
      agentDoes(agent, 'messages', guest.id, { message: 'two' }),
    ],
  );

  assert.deepEqual(statuses(answers), [201, 201]);
  await delay(100);
  assert.equal(emailsAbout(guest.id).length, 1);
  assert.ok(
    (await supportRow(guest.id)).agent_reply_emailed_at instanceof Date,
  );

  const sentAgo = (ms) =>
    sql(
      `UPDATE public.support_conversations SET agent_reply_emailed_at = $2
       WHERE id = $1`,
      [guest.id, new Date(Date.now() - ms)],
    );
  await sentAgo(14 * 60_000);
  await agentDoes(agent, 'messages', guest.id, { message: 'three' });
  assert.equal(emailsAbout(guest.id).length, 1);
  await sentAgo(15 * 60_000 + 1000);
  await agentDoes(agent, 'messages', guest.id, { message: 'four' });
  assert.equal(emailsAbout(guest.id).length, 2);
});

void test('two sign-ins at once move each matching guest request once', async () => {
  const customer = await supportUser();
  const email = await emailOf(customer);
  const one_ = await insertGuestRequest(email);
  const two = await insertGuestRequest(email);
  const foreign = await insertGuestRequest('not-mine@example.invalid');
  assert.equal((await openLink(one_.id)).status, 200);
  const tokens = [one_.token, two.token, foreign.token];

  const answers = await whileRowIsLocked('profiles', customer.id, () => [
    linkAccount(customer, ...tokens),
    linkAccount(customer, ...tokens),
  ]);

  assert.deepEqual(statuses(answers), [200, 200]);
  assert.equal(answers[0].body.linked + answers[1].body.linked, 2);
  for (const { id } of [one_, two]) {
    const row = await supportRow(id);
    assert.equal(row.customer_id, customer.id);
    assert.equal(row.guest_token, null);
    assert.equal(await tokenRows(id), 0);
    assert.equal(await linkedEvents(id), 1);
    await assertHistoryIsAChain(id);
  }
  assert.equal((await supportRow(foreign.id)).customer_id, null);
  assert.equal((await supportRead({ token: one_.token }, one_.id)).status, 404);
  assert.equal((await openLink(one_.id)).status, 410);
});

void test('linking and creating at once lose nothing', async () => {
  const customer = await supportUser();
  const guest = await insertGuestRequest(await emailOf(customer));

  const [linked, created] = await whileRowIsLocked(
    'profiles',
    customer.id,
    () => [linkAccount(customer, guest.token), supportCreate(customer, 'new')],
  );

  assert.equal(linked.status, 200);
  assert.equal(linked.body.linked, 1);
  const { count } = await one(
    'SELECT count(*) FROM public.support_conversations WHERE customer_id = $1',
    [customer.id],
  );
  // Linked first: creating finds it and returns it. Created first: both remain.
  if (created.status === 200) {
    assert.equal(created.body.conversation.id, guest.id);
    assert.equal(count, '1');
  } else {
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(count, '2');
  }
});

void test('opening the link while the account takes the request leaves no guest token', async () => {
  const customer = await supportUser();
  const guest = await insertGuestRequest(await emailOf(customer));

  const [linked, opened] = await whileRowIsLocked(
    'support_conversations',
    guest.id,
    () => [linkAccount(customer, guest.token), openLink(guest.id)],
  );

  assert.equal(linked.body.linked, 1);
  assert.ok([200, 410].includes(opened.status), String(opened.status));
  assert.equal(await tokenRows(guest.id), 0);
  if (opened.body.guestToken) {
    const stale = { token: opened.body.guestToken };
    assert.equal((await supportRead(stale, guest.id)).status, 404);
  }
});

void test('the history filters and searches real rows', async () => {
  const agent = await supportUser('support_agent');
  const other = await supportUser('support_agent');
  const percent = await insertGuestRequest(
    'history-a@example.invalid',
    'Zed 100% Sure',
  );
  const under = await insertGuestRequest(
    'history_b@example.invalid',
    'Zed 100x Sure',
  );
  const customer = await supportUser();
  await sql('UPDATE public.profiles SET full_name = $2 WHERE id = $1', [
    customer.id,
    'Zed Customer',
  ]);
  const mine = await openRequest(customer);
  await agentDoes(agent, 'claim', mine);
  await agentDoes(agent, 'release', mine);
  await agentDoes(other, 'claim', mine);
  await sql(
    `UPDATE public.support_conversations SET created_at = '2026-01-15T21:30:00Z'
     WHERE id = $1`,
    [percent.id],
  );

  const history = async (query) => {
    const res = await support(
      'get',
      `staff/support/conversations?${query}`,
      agent,
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const found = async (query) =>
    (await history(query)).conversations.map((row) => row.id);

  assert.deepEqual(await found('q=zed'), [mine, under.id, percent.id]);
  // % and _ are ordinary characters.
  assert.deepEqual(await found(`q=${encodeURIComponent('100%')}`), [
    percent.id,
  ]);
  assert.deepEqual(await found('q=history_b'), [under.id]);
  assert.deepEqual(await found('q=HISTORY-A@EXAMPLE'), [percent.id]);
  assert.deepEqual(await found(`q=${await emailOf(customer)}`), [mine]);
  // 21:30 UTC on 15 January is 16 January in Istanbul.
  assert.deepEqual(await found('q=zed&from=2026-01-16&to=2026-01-16'), [
    percent.id,
  ]);
  assert.deepEqual(await found('q=zed&to=2026-01-15'), []);
  for (const who of [agent, other]) {
    assert.deepEqual(await found(`q=zed&agentId=${who.id}`), [mine]);
  }
  assert.deepEqual(await found('q=zed&status=active'), [mine]);
  const page = await history('q=zed&page=2');
  assert.deepEqual([page.total, page.conversations.length], [3, 0]);
  const agents = await support('get', 'staff/support/agents', agent);
  assert.ok(agents.body.some((row) => row.id === other.id));
});

// SCRUM-48 and SCRUM-50. Attached files and the customer details, against real tables.
const MB = 1024 * 1024;

/** A file of `size` bytes that starts like the real thing. */
function testFile(start, size = start.length) {
  const file = Buffer.alloc(size);
  Buffer.from(start, 'latin1').copy(file);
  return file;
}
const testJpeg = (size) => testFile('\xff\xd8\xff\xe0JFIF', size);
const testPdf = () => testFile('%PDF-1.7\n');
const testMp4 = (size) => testFile('\0\0\0\x20ftypisom\0\0\x02\0', size);

function uploadFiles(path, who, files) {
  const req = server()
    .post(`/api/${path}`)
    .set('Authorization', who.authorization)
    .field('message', 'See the files');
  for (const [name, data] of files) req.attach('files', data, name);
  return req.then((response) => response);
}

const attachmentRows = async (id) =>
  (
    await sql(
      `SELECT a.id, a.file_name, a.mime_type, a.media_category, a.size_bytes,
              a.storage_path
       FROM public.support_attachments a
       JOIN public.support_messages m ON m.id = a.message_id
       WHERE m.conversation_id = $1 ORDER BY a.id`,
      [id],
    )
  ).rows;

const downloadFile = (who, id) =>
  server()
    .get(`/api/support/attachments/${id}`)
    .set('Authorization', who.authorization)
    .buffer(true)
    .parse((res, done) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    })
    .then((response) => response);

void test('attached files are real rows at the size limits, and come back byte for byte', async () => {
  const customer = await supportUser();
  const stranger = await supportUser();
  const agent = await supportUser('support_agent');
  const id = await openRequest(customer);
  await agentDoes(agent, 'claim', id);
  const files = [
    ['dekont şubat.jpg', testJpeg(10 * MB)],
    ['receipt.pdf', testPdf()],
    // Exactly the largest size the table's constraint allows.
    ['swing.mp4', testMp4(25 * MB)],
  ];

  const sent = await uploadFiles(
    `support/conversations/${id}/messages`,
    customer,
    files,
  );
  const replied = await uploadFiles(
    `staff/support/conversations/${id}/messages`,
    agent,
    [['guide.pdf', testPdf()]],
  );

  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(replied.status, 201, JSON.stringify(replied.body));
  const rows = await attachmentRows(id);
  assert.deepEqual(
    rows.map((row) => [
      row.file_name,
      row.mime_type,
      row.media_category,
      Number(row.size_bytes),
    ]),
    [
      ['dekont şubat.jpg', 'image/jpeg', 'image', 10 * MB],
      ['receipt.pdf', 'application/pdf', 'pdf', files[1][1].length],
      ['swing.mp4', 'video/mp4', 'video', 25 * MB],
      ['guide.pdf', 'application/pdf', 'pdf', testPdf().length],
    ],
  );
  for (const [index, [, data]] of files.entries()) {
    const stored = await readFile(
      join(uploadsFolder, rows[index].storage_path),
    );
    assert.ok(stored.equals(data));
    const mine = await downloadFile(customer, rows[index].id);
    assert.equal(mine.status, 200);
    assert.ok(mine.body.equals(data));
    assert.equal((await downloadFile(stranger, rows[index].id)).status, 404);
  }
  assert.equal((await downloadFile(agent, rows[0].id)).status, 200);
  const view = await supportRead(customer, id);
  assert.deepEqual(
    view.body.messages.map((message) => message.attachments.length),
    [0, 3, 1],
  );

  await sql('DELETE FROM public.support_conversations WHERE id = $1', [id]);
  assert.equal(
    (
      await sql(
        'SELECT 1 FROM public.support_attachments WHERE id = ANY($1::bigint[])',
        [rows.map((row) => row.id)],
      )
    ).rowCount,
    0,
  );
});

void test('an upload that races the request closing keeps a file only with its message', async () => {
  const customer = await supportUser();
  const agent = await supportUser('support_agent');
  const id = await openRequest(customer);
  await agentDoes(agent, 'claim', id);
  const before = (await readdir(uploadsFolder)).length;

  const [uploaded, closed] = await whileRowIsLocked(
    'support_conversations',
    id,
    () => [
      uploadFiles(`staff/support/conversations/${id}/messages`, agent, [
        ['guide.pdf', testPdf()],
      ]),
      supportClose(customer, id),
    ],
  );

  assert.ok([201, 409].includes(uploaded.status), String(uploaded.status));
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const rows = await attachmentRows(id);
  assert.equal(rows.length, uploaded.status === 201 ? 1 : 0);
  assert.equal((await readdir(uploadsFolder)).length, before + rows.length);
});

void test('the customer details come from the real cart, orders and wishlist', async () => {
  const buyer = await checkoutCustomer();
  const other = await checkoutCustomer();
  const agent = await supportUser('support_agent');
  const bought = await checkoutProduct('Details bought product', {
    stock_quantity: 20,
  });
  const carted = await checkoutProduct('Details cart product', {
    price: '50.00',
    discount_rate: '10',
  });
  const wanted = await checkoutProduct('Details wished product', {
    stock_quantity: 0,
  });
  const retired = await checkoutProduct('Details retired product');
  const orders = [];
  for (let i = 0; i < 6; i++) {
    orders.push((await purchaseReviewItems(buyer, [bought])).order);
  }
  await cartAdd(buyer, carted, 2);
  await cartAdd(other, bought);
  await sql(
    `INSERT INTO public.wishlist_items (user_id, product_id, created_at)
     VALUES ($1, $2, now() - interval '1 day'), ($1, $3, now()), ($4, $5, now())`,
    [buyer.id, wanted, retired, other.id, carted],
  );
  await sql('UPDATE public.products SET is_active = false WHERE id = $1', [
    retired,
  ]);
  const id = await openRequest(buyer);

  const res = await support(
    'get',
    `staff/support/conversations/${id}/customer`,
    agent,
  );

  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.email, buyer.email);
  assert.equal(res.body.name, 'Checkout Customer');
  assert.ok(!Number.isNaN(Date.parse(res.body.memberSince)));
  assert.deepEqual(res.body.cart, {
    items: [
      {
        productId: String(carted),
        name: 'Details cart product',
        quantity: 2,
        price: 45,
        lineTotal: 90,
      },
    ],
    total: 90,
  });
  assert.deepEqual(
    res.body.orders.map((order) => order.id),
    orders
      .slice(1)
      .reverse()
      .map((order) => Number(order.orderId)),
  );
  assert.deepEqual(res.body.orders[0].items, [
    { name: 'Details bought product', quantity: 1 },
  ]);
  assert.equal(res.body.orders[0].status, 'processing');
  assert.deepEqual(res.body.wishlist, [
    {
      productId: Number(wanted),
      name: 'Details wished product',
      price: 20,
      inStock: false,
    },
  ]);
  assert.ok(!/address|Istanbul|invoice|card/i.test(JSON.stringify(res.body)));
  const forBuyer = await support(
    'get',
    `staff/support/conversations/${id}/customer`,
    buyer,
  );
  assert.equal(forBuyer.status, 403);
});

// SCRUM-118. The demo seed on the real tables: orders in every delivery status through the real
// checkout, a comment waiting for approval, a sold-out product, and nothing new the second time.
void test('the demo seed fills a database once and changes nothing the second time', async () => {
  const [
    demo,
    { CartService },
    { CartViewService },
    { CheckoutService },
    { DeliveriesService },
    { ReviewsService },
  ] = await Promise.all([
    import('../dist/scripts/demo-data.js'),
    import('../dist/cart/cart.service.js'),
    import('../dist/cart/cart.view.js'),
    import('../dist/checkout/checkout.service.js'),
    import('../dist/deliveries/deliveries.service.js'),
    import('../dist/reviews/reviews.service.js'),
  ]);

  const managerId = await insertStaff(
    'product_manager',
    demo.PRODUCT_MANAGER_EMAIL,
  );
  const casey = randomUUID();
  await sql('INSERT INTO auth.users (id) VALUES ($1)', [casey]);
  await sql(
    `INSERT INTO public.profiles (id, email, full_name, role)
     VALUES ($1, $2, $3, 'customer')`,
    [casey, demo.HISTORY_CUSTOMER.email, demo.HISTORY_CUSTOMER.fullName],
  );
  const { id: demoCategory } = await one(
    `INSERT INTO public.categories (name, slug, display_order)
     VALUES ('Demo seed', 'demo-seed', 99) RETURNING id`,
  );
  const models = [
    ...new Set([
      ...demo.DEMO_ORDERS.flatMap((order) => order.models),
      demo.SOLD_OUT_MODEL,
    ]),
  ];
  for (const model of models) {
    await sql(
      `INSERT INTO public.products
         (sku, name, model, serial_number, description, category_id,
          stock_quantity, price, discount_rate, popularity, distributor)
       VALUES ($1, $2, $3, $4, 'Demo seed product', $5, $6, 60, 0, 0, 'Test distributor')`,
      [
        `SEED-${model}`,
        `Seed ${model}`,
        model,
        `SN-${model}`,
        demoCategory,
        model === demo.SOLD_OUT_MODEL ? 0 : 10,
      ],
    );
  }

  const tools = {
    prisma,
    carts: app.get(CartService, { strict: false }),
    cartView: app.get(CartViewService, { strict: false }),
    checkout: app.get(CheckoutService, { strict: false }),
    deliveries: app.get(DeliveriesService, { strict: false }),
    reviews: app.get(ReviewsService, { strict: false }),
  };
  const state = async () => ({
    orders: (
      await sql(
        'SELECT id, status, delivery_fee, total_amount, created_at, delivered_at FROM public.orders WHERE user_id = $1 ORDER BY id',
        [casey],
      )
    ).rows,
    deliveries: (
      await sql(
        `SELECT order_id, status, delivered_at FROM public.deliveries WHERE customer_id = $1 ORDER BY id`,
        [casey],
      )
    ).rows,
    reviews: (
      await sql(
        `SELECT comment_status, rating FROM public.reviews WHERE user_id = $1 ORDER BY id`,
        [casey],
      )
    ).rows,
    invoices: (
      await one(
        'SELECT count(*)::int AS n FROM public.invoices WHERE user_id = $1',
        [casey],
      )
    ).n,
    payments: (
      await one(
        `SELECT count(*)::int AS n FROM public.payments p JOIN public.orders o ON o.id = p.order_id WHERE o.user_id = $1`,
        [casey],
      )
    ).n,
    stock: (
      await sql(
        'SELECT model, stock_quantity FROM public.products WHERE category_id = $1 ORDER BY model',
        [demoCategory],
      )
    ).rows,
    cart: (
      await one(
        `SELECT count(*)::int AS n FROM public.cart_items ci JOIN public.carts c ON c.id = ci.cart_id WHERE c.user_id = $1`,
        [casey],
      )
    ).n,
  });

  const seedStartedAt = Date.now();
  const first = await demo.seedDemoData(tools, casey);
  const seedFinishedAt = Date.now();
  assert.deepEqual(first, {
    ordersCreated: 4,
    ordersAlreadyThere: false,
    soldOut: demo.SOLD_OUT_MODEL,
  });
  const afterFirst = await state();
  assert.deepEqual(
    afterFirst.orders
      .map((row) => row.status)
      .sort((a, b) => a.localeCompare(b)),
    ['delivered', 'delivered', 'in_transit', 'processing'],
  );
  // One delivery row per product: 1 + 2 + 2 + 1, in every status.
  assert.deepEqual(
    afterFirst.deliveries.map(({ status }) => status).sort((a, b) => a.localeCompare(b)),
    ['delivered', 'delivered', 'delivered', 'in_transit', 'in_transit', 'processing'],
  );
  assert.deepEqual(
    afterFirst.reviews.map((row) => row.comment_status),
    ['approved', 'pending'],
  );
  assert.deepEqual(
    [afterFirst.invoices, afterFirst.payments, afterFirst.cart],
    [4, 4, 0],
  );
  assert.equal(
    afterFirst.stock.find((row) => row.model === demo.SOLD_OUT_MODEL)
      .stock_quantity,
    0,
  );
  assert.equal(
    afterFirst.stock.find((row) => row.model === 'NK-AF1-WHT').stock_quantity,
    9,
  );
  assert.equal(
    afterFirst.stock.find((row) => row.model === 'PM-CAP-WHT').stock_quantity,
    9,
  );
  const oldOrder = await one(
    `SELECT o.id, o.created_at, o.delivered_at, oi.id AS item_id, p.processed_at, i.issued_at
       FROM public.orders o
       JOIN public.order_items oi ON oi.order_id = o.id
       JOIN public.payments p ON p.order_id = o.id
       JOIN public.invoices i ON i.order_id = o.id
      WHERE o.user_id = $1 AND oi.product_model = 'PM-CAP-WHT'`,
    [casey],
  );
  const fortyDays = 40 * 24 * 60 * 60 * 1000;
  assert.ok(oldOrder.created_at.getTime() >= seedStartedAt - fortyDays);
  assert.ok(oldOrder.created_at.getTime() <= seedFinishedAt - fortyDays);
  assert.deepEqual(oldOrder.processed_at, oldOrder.created_at);
  assert.deepEqual(oldOrder.issued_at, oldOrder.created_at);
  const oldDelivery = afterFirst.deliveries.find((row) => row.order_id === oldOrder.id);
  assert.equal(oldDelivery.status, 'delivered');
  assert.deepEqual(oldDelivery.delivered_at, oldOrder.delivered_at);
  assert.ok(oldOrder.delivered_at.getTime() >= seedStartedAt);

  const buyer = { authorization: `Bearer ${await tokenFor(casey)}` };
  const history = await orderHistory(buyer);
  const expired = history.find(({ id }) => String(id) === oldOrder.id);
  assert.equal(expired.status, 'delivered');
  assert.equal(expired.items[0].returnableQuantity, 0);
  const recent = history.find(
    ({ id, status }) => String(id) !== oldOrder.id && status === 'delivered',
  );
  assert.ok(recent.items.every(({ returnableQuantity }) => returnableQuantity === 1));
  const late = await askReturn(buyer, oldOrder.id, [[oldOrder.item_id, 1]]).expect(409);
  assert.match(late.body.message, /^Returns for this order closed on /);

  const pending = await one(
    `SELECT comment FROM public.reviews WHERE user_id = $1 AND comment_status = 'pending'`,
    [casey],
  );
  assert.match(pending.comment, /darker than in the photo/);
  assert.equal(
    (
      await one(
        `SELECT moderated_by FROM public.reviews WHERE user_id = $1 AND comment_status = 'approved'`,
        [casey],
      )
    ).moderated_by,
    managerId,
  );

  const second = await demo.seedDemoData(tools, casey);
  assert.equal(second.ordersAlreadyThere, true);
  assert.equal(second.ordersCreated, 0);
  assert.deepEqual(await state(), afterFirst);
});

// SCRUM-40. The regular store API and the pricing write share the same local PostgreSQL tables.
void test('wishlist discounts send the rounded price to the customers who saved the product', async () => {
  const owner = await supportUser();
  const otherOwner = await supportUser();
  const removed = await supportUser();
  const manager = await supportUser('sales_manager');
  const productId = await insertProduct({
    name: 'Wishlist Training Ball',
    price: '19.99',
    description: 'Discount test',
  });
  const itemPath = `me/wishlist/items/${productId}`;
  const noticePath = 'me/notifications/discounts';
  const requestAs = (who, method, path) =>
    server()[method](`/api/${path}`).set('Authorization', who.authorization);

  await server().get('/api/me/wishlist').expect(401);
  await server().get(`/api/${noticePath}`).expect(401);
  await requestAs(manager, 'put', itemPath).expect(403);
  await requestAs(manager, 'get', noticePath).expect(403);
  await requestAs(owner, 'put', 'me/wishlist/items/invalid').expect(400);
  await requestAs(owner, 'put', 'me/wishlist/items/9223372036854775807').expect(404);

  await requestAs(owner, 'put', itemPath).expect(200);
  const resaved = await requestAs(owner, 'put', itemPath).expect(200);
  assert.deepEqual(resaved.body.map(({ id }) => String(id)), [productId]);
  const guestMerge = await requestAs(otherOwner, 'post', 'me/wishlist/merge')
    .send({ productIds: [productId, productId, '9223372036854775807'] })
    .expect(200);
  assert.deepEqual(guestMerge.body.map(({ id }) => String(id)), [productId]);

  await requestAs(removed, 'put', itemPath).expect(200);
  await requestAs(removed, 'delete', itemPath).expect(200);
  const removedAgain = await requestAs(removed, 'delete', itemPath).expect(200);
  assert.deepEqual(removedAgain.body, []);

  const activate = 'UPDATE public.products SET discount_rate = 50 WHERE id = $1';
  await sql(activate, [productId]);
  await sql(activate, [productId]);
  await sql('UPDATE public.products SET stock_quantity = 9 WHERE id = $1', [productId]);

  const catalogue = await server().get(`/api/products/${productId}`).expect(200);
  assert.equal(catalogue.body.price, 10);
  const wishlist = await requestAs(owner, 'get', 'me/wishlist').expect(200);
  assert.equal(wishlist.body[0].price, catalogue.body.price);

  const first = await requestAs(owner, 'get', noticePath).expect(200);
  assert.equal(first.headers['cache-control'], 'private, no-store');
  assert.equal(first.body.length, 1);
  const [notice] = first.body;
  assert.equal(notice.title, 'Wishlist Training Ball');
  assert.equal(notice.body, 'Discounted price when sent: $10.00');
  assert.equal(String(notice.productId), productId);
  assert.equal(notice.isRead, false);
  const second = await requestAs(otherOwner, 'get', noticePath).expect(200);
  assert.equal(second.body.length, 1);
  assert.notEqual(second.body[0].id, notice.id);
  const third = await requestAs(removed, 'get', noticePath).expect(200);
  assert.deepEqual(third.body, []);

  const mark = `${noticePath}/${notice.id}/read`;
  await requestAs(otherOwner, 'patch', mark).expect(404);
  await requestAs(owner, 'patch', mark).expect(200);
  await requestAs(owner, 'patch', mark).expect(200);
  const read = await requestAs(owner, 'get', noticePath).expect(200);
  assert.equal(read.body[0].isRead, true);
  const otherUnread = await requestAs(otherOwner, 'get', noticePath).expect(200);
  assert.equal(otherUnread.body[0].isRead, false);
});

void test('wishlist discount notices are transactional and preserve the price after product changes', async () => {
  const owner = await supportUser();
  const productId = await insertProduct({
    name: 'Wishlist Running Mat',
    price: '0.05',
    description: 'Discount rounding test',
  });
  await server().put(`/api/me/wishlist/items/${productId}`)
    .set('Authorization', owner.authorization)
    .expect(200);
  const storedNotices = async () => (
    await sql(
      'SELECT title, body FROM public.notifications WHERE user_id = $1 ORDER BY id',
      [owner.id],
    )
  ).rows;
  const newRate = (rate) => sql(
    'UPDATE public.products SET discount_rate = $2 WHERE id = $1',
    [productId, rate],
  );

  await newRate(1);
  assert.deepEqual(await storedNotices(), [], '$0.05 still rounds to the list price');

  await sql('BEGIN');
  try {
    await newRate(20);
    assert.equal((await storedNotices()).length, 1);
  } finally {
    await sql('ROLLBACK');
  }
  assert.deepEqual(await storedNotices(), []);

  await newRate(20);
  await newRate(21);
  assert.deepEqual(await storedNotices(), [{
    title: 'Wishlist Running Mat',
    body: 'Discounted price when sent: $0.04',
  }]);

  await sql(
    "UPDATE public.products SET name = 'Archived Mat', is_active = false WHERE id = $1",
    [productId],
  );
  await newRate(60);
  assert.equal((await storedNotices()).length, 1);
  const archived = await server().get('/api/me/notifications/discounts')
    .set('Authorization', owner.authorization)
    .expect(200);
  assert.equal(archived.body[0].productId, null);
  assert.equal(archived.body[0].title, 'Wishlist Running Mat');

  await sql('UPDATE public.products SET is_active = true WHERE id = $1', [productId]);
  await newRate(0);
  await sql('DELETE FROM public.products WHERE id = $1', [productId]);
  const history = await server().get('/api/me/notifications/discounts')
    .set('Authorization', owner.authorization)
    .expect(200);
  assert.deepEqual(history.body.map(({ title, body, productId }) => ({ title, body, productId })), [
    { title: 'Archived Mat', body: 'Discounted price when sent: $0.02', productId: null },
    { title: 'Wishlist Running Mat', body: 'Discounted price when sent: $0.04', productId: null },
  ]);
});

// SCRUM-38. The sales manager's discount route writes the product row; the trigger sends the notice.
void test('pricing emails only new committed wishlist notices, even on concurrent replay or mail failure', async () => {
  const manager = await supportUser('sales_manager');
  const name = 'Wishlist Trail Shoe';
  const id = await insertProduct({ name, price: '100.00', description: name });
  const recipients = ['first', 'second', 'unsubscribed'].map(
    (prefix) => `${prefix}-wishlist@example.invalid`,
  );
  const [first, second, outsider] = recipients;
  const owners = [];
  for (const email of recipients) {
    const userId = await insertStaff('customer', email);
    if (email === outsider) continue;
    owners.push(userId);
    await server().put(`/api/me/wishlist/items/${id}`)
      .set('Authorization', `Bearer ${await tokenFor(userId)}`)
      .expect(200);
  }
  // An old unsent notice on this product must not be picked up by the new change.
  await sql(
    `INSERT INTO public.notifications (user_id, type, title, body, product_id)
     VALUES ($1, 'discount', $2, 'Previous sale', $3)`,
    [owners[0], name, id],
  );
  const discount = (ids) => server().post('/api/staff/pricing/discount')
    .set('Authorization', manager.authorization)
    .send({ productIds: ids, discountRate: 20 });
  const attempts = () => discountEmails.filter((m) => m.text.startsWith(name + '\n'));
  const waitForMail = async (expectedAttempts, expectedSent) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const { sent } = await one(
        'SELECT count(emailed_at)::int AS sent FROM public.notifications WHERE product_id = $1',
        [id],
      );
      if (sent >= expectedSent && attempts().length >= expectedAttempts) return;
      await delay(20);
    }
    assert.fail('Wishlist email delivery did not settle.');
  };

  await discount([id, '9223372036854775807']).expect(404);
  discountEmailFailures.add(second);
  try {
    const results = await Promise.all([
      discount([id, id]).expect(200),
      discount([id]).expect(200),
    ]);
    for (const result of results) {
      assert.equal(result.body[0].salePrice, 80);
      assert.ok(!JSON.stringify(result.body).includes('@example.invalid'));
    }
    await waitForMail(2, 1);
    await discount([id]).expect(200);
  } finally {
    discountEmailFailures.delete(second);
  }
  const revised = await server().patch(`/api/staff/pricing/${id}`)
    .set('Authorization', manager.authorization)
    .send({ price: 90 })
    .expect(200);
  assert.equal(revised.body.salePrice, 72);
  await waitForMail(4, 3);
  const sent = attempts();
  assert.equal(sent.length, 4);
  assert.ok(sent.every((message) => message.committed));
  for (const recipient of [first, second]) {
    assert.deepEqual(
      sent.filter(({ to }) => to === recipient).map(({ text }) => text),
      ['80.00', '72.00'].map((price) => `${name}\n\nDiscounted price when sent: $${price}`),
    );
  }
  const unsent = await sql(
    `SELECT user_id, body FROM public.notifications
     WHERE product_id = $1 AND emailed_at IS NULL ORDER BY id`, [id],
  );
  assert.deepEqual(unsent.rows, [
    { user_id: owners[0], body: 'Previous sale' },
    { user_id: owners[1], body: 'Discounted price when sent: $80.00' },
  ]);
});

void test('a discount set through the pricing route notifies the wishlist owner once', async () => {
  const owner = await supportUser();
  const manager = await supportUser('sales_manager');
  const productId = await insertProduct({
    name: 'Pricing Route Racket',
    price: '19.99',
    description: 'Pricing route test',
  });
  await server().put(`/api/me/wishlist/items/${productId}`)
    .set('Authorization', owner.authorization)
    .expect(200);
  const discount = (productIds, discountRate) => server()
    .post('/api/staff/pricing/discount')
    .set('Authorization', manager.authorization)
    .send({ productIds, discountRate });

  await discount([productId, '9223372036854775807'], 50).expect(404);
  assert.equal(
    (await one('SELECT discount_rate FROM public.products WHERE id = $1', [productId]))
      .discount_rate,
    '0.00',
  );

  const { body } = await discount([productId, productId], 50).expect(200);
  assert.equal(body.length, 1);
  assert.equal(body[0].salePrice, 10);
  await discount([productId], 50).expect(200);

  const notices = await server().get('/api/me/notifications/discounts')
    .set('Authorization', owner.authorization)
    .expect(200);
  assert.deepEqual(
    notices.body.map(({ title, body: text }) => ({ title, text })),
    [{ title: 'Pricing Route Racket', text: 'Discounted price when sent: $10.00' }],
  );
});

// SCRUM-52. Going from 30% to 10% off, or raising the list price, makes the product dearer.
void test('a saved product that gets dearer sends no discount notice and no email', async () => {
  const owner = await supportUser();
  const manager = await supportUser('sales_manager');
  const name = 'Cheaper Only Glove';
  const productId = await insertProduct({ name, price: '100.00', description: name });
  await server().put(`/api/me/wishlist/items/${productId}`)
    .set('Authorization', owner.authorization)
    .expect(200);
  const change = async (body, salePrice) => {
    const saved = await server().patch(`/api/staff/pricing/${productId}`)
      .set('Authorization', manager.authorization)
      .send(body)
      .expect(200);
    assert.equal(saved.body.salePrice, salePrice);
    const notices = await sql(
      'SELECT body FROM public.notifications WHERE product_id = $1 ORDER BY id',
      [productId],
    );
    return notices.rows.map((row) => row.body.replace('Discounted price when sent: ', ''));
  };

  assert.deepEqual(await change({ discountRate: 30 }, 70), ['$70.00']);
  assert.deepEqual(await change({ discountRate: 10 }, 90), ['$70.00'], '30% to 10% off is dearer');
  assert.deepEqual(await change({ price: 150 }, 135), ['$70.00'], 'a higher list price is dearer');
  assert.deepEqual(
    await change({ price: 200, discountRate: 20 }, 160),
    ['$70.00'],
    'a bigger discount on a much higher price is still dearer',
  );
  assert.deepEqual(await change({ discountRate: 0 }, 200), ['$70.00'], 'the sale ended');
  assert.deepEqual(await change({ discountRate: 40 }, 120), ['$70.00', '$120.00']);

  const mine = () => discountEmails.filter((mail) => mail.text.startsWith(`${name}\n`));
  const deadline = Date.now() + 5000;
  while (mine().length < 2 && Date.now() < deadline) await delay(20);
  assert.deepEqual(
    mine().map(({ text }) => text),
    ['70.00', '120.00'].map((price) => `${name}\n\nDiscounted price when sent: $${price}`),
  );
});

async function discountRace(gate, startFirst, startSecond) {
  const holder = new Client({
    connectionString,
    connectionTimeoutMillis: 2_000,
  });
  const requests = [];
  const start = (makeRequest) => {
    const request = makeRequest()
      .timeout({ deadline: 6_000 })
      .expect(200)
      .then();
    requests.push(request);
    // Keep a rejection handled while PostgreSQL establishes the lock order.
    void request.catch(() => {});
  };
  const blockedBy = async (blocker, message) => {
    const deadline = performance.now() + 2_000;
    do {
      const waiting = await one(
        `SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND $1::integer = ANY(pg_blocking_pids(pid))`,
        [blocker],
      );
      if (waiting) return waiting.pid;
    } while (performance.now() < deadline);
    assert.fail(message);
  };

  try {
    await holder.connect();
    await holder.query('BEGIN');
    await holder.query("SET LOCAL lock_timeout = '2s'");
    const {
      rows: [{ pid }],
    } = await holder.query('SELECT pg_backend_pid() AS pid');
    await holder.query(gate);
    start(startFirst);
    const firstPid = await blockedBy(
      pid,
      'the first request must reach the table gate',
    );
    start(startSecond);
    await blockedBy(
      firstPid,
      'the second request must wait behind the first on the product',
    );
    await holder.query('COMMIT');
    await Promise.all(requests);
  } finally {
    // Closing the connection releases the gate even when an assertion fails.
    await holder.end();
    await Promise.allSettled(requests);
  }
}

void test('concurrent wishlist edits serialize with the discount and determine who receives a notice', async () => {
  const customer = await supportUser();
  const manager = await supportUser('sales_manager');
  for (const [method, wishlistFirst, receivesNotice] of [
    ['put', true, true],
    ['put', false, false],
    ['delete', true, false],
    ['delete', false, true],
  ]) {
    const label = `${method}, ${wishlistFirst ? 'wishlist first' : 'discount first'}`;
    const productId = await checkoutProduct(`Concurrent sale: ${label}`, {
      price: '100.00',
    });
    const itemPath = `/api/me/wishlist/items/${productId}`;
    const changeWishlist = () =>
      server()[method](itemPath).set('Authorization', customer.authorization);
    const discount = (productIds = [productId], discountRate = 20) =>
      server()
        .post('/api/staff/pricing/discount')
        .set('Authorization', manager.authorization)
        .send({ productIds, discountRate });
    const notices = async () =>
      (
        await server()
          .get('/api/me/notifications/discounts')
          .set('Authorization', customer.authorization)
          .expect(200)
      ).body.filter((notice) => String(notice.productId) === productId);

    if (method === 'delete') {
      await server()
        .put(itemPath)
        .set('Authorization', customer.authorization)
        .expect(200);
    }
    // Each gate pauses the first request after it has locked the product row,
    // without making the other request wait directly on the gate holder.
    if (wishlistFirst) {
      await discountRace(
        'LOCK TABLE public.wishlist_items IN SHARE MODE',
        changeWishlist,
        discount,
      );
    } else {
      await discountRace(
        'LOCK TABLE public.notifications IN SHARE MODE',
        discount,
        changeWishlist,
      );
    }

    const { body: wishlist } = await server()
      .get('/api/me/wishlist')
      .set('Authorization', customer.authorization)
      .expect(200);
    assert.equal(
      wishlist.some(({ id }) => String(id) === productId),
      method === 'put',
      label,
    );
    const originalNotices = await notices();
    assert.deepEqual(
      originalNotices.map(({ body }) => body),
      receivesNotice ? ['Discounted price when sent: $80.00'] : [],
      label,
    );
    if (method === 'put' && wishlistFirst) {
      // A new rate would send another notice if the bulk write committed.
      await discount([productId, '9223372036854775807'], 30).expect(404);
      assert.equal(
        (await server().get(`/api/products/${productId}`).expect(200)).body
          .price,
        80,
      );
      assert.deepEqual(
        await notices(),
        originalNotices,
        'the failed bulk update rolls back its notice',
      );
    }
    await discount().expect(200);
    assert.deepEqual(await notices(), originalNotices, `replay: ${label}`);
  }
});

async function downloadedInvoiceText(download) {
  const { body: pdf } = await download
    .buffer(true)
    .parse((stream, done) => {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => done(null, Buffer.concat(chunks)));
    })
    .expect('Content-Type', 'application/pdf')
    .expect(200);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  // PDFKit compresses the page streams and writes Helvetica text as hex strings in TJ operators.
  const pages = [
    ...pdf
      .toString('latin1')
      .matchAll(/\/Length (\d+)\n\/Filter \/FlateDecode\n>>\nstream\n/g),
  ].map((match) => {
    const start = match.index + match[0].length;
    return inflateSync(pdf.subarray(start, start + Number(match[1]))).toString(
      'latin1',
    );
  });
  return pages
    .join('\n')
    .split('\n')
    .filter((line) => line.endsWith(' TJ'))
    .map((line) =>
      [...line.matchAll(/<([0-9a-f]*)>/gi)]
        .map((match) => Buffer.from(match[1], 'hex').toString('latin1'))
        .join(''),
    )
    .join('\n');
}

void test('each delivery opens its own order invoice and keeps the saved shipping details', async () => {
  const buyer = await checkoutCustomer();
  const manager = await supportUser('product_manager');
  const { id: categoryId } = await one(
    "INSERT INTO public.categories (name, slug) VALUES ('Delivery invoice products', 'delivery-invoice-products') RETURNING id",
  );
  const fixtures = [
    {
      deliveryRecipient: 'Sam Rivers',
      deliveryAddress: '12 First Street, Istanbul',
      products: ['Delivery invoice racket', 'Delivery invoice shoes'],
    },
    {
      deliveryRecipient: 'Jo Morgan',
      deliveryAddress: '34 Second Street, Istanbul',
      products: ['Delivery invoice ball'],
    },
  ];
  const placed = [];
  for (const fixture of fixtures) {
    const { products, ...shipping } = fixture;
    for (const product of products) {
      const productId = await checkoutProduct(product, { category_id: categoryId });
      await cartAdd(buyer, productId);
    }
    const { body: order } = await checkout(
      buyer,
      await reviewedCartFor(buyer),
      shipping,
    ).expect(201);
    await waitForInvoiceEmail(order.invoiceId);
    const { body: invoice } = await server()
      .get(`/api/me/invoices/${order.invoiceId}`)
      .set('Authorization', buyer.authorization)
      .expect(200);
    placed.push({ ...fixture, order, invoice });
  }

  const list = async () =>
    (await server().get('/api/staff/deliveries')
      .set('Authorization', manager.authorization)
      .expect(200)).body;
  const rows = await list();
  const firstDelivery = rows.find((row) => String(row.orderId) === placed[0].order.orderId);
  assert.ok(firstDelivery?.invoice);
  const restrictedPdf = `/api/staff/invoices/${firstDelivery.invoice.id}/pdf`;
  await server().get(restrictedPdf).expect(401);
  await server().get(restrictedPdf).set('Authorization', buyer.authorization).expect(403);

  for (const { order, invoice, products, deliveryRecipient, deliveryAddress } of placed) {
    const orderRows = rows.filter((row) => String(row.orderId) === order.orderId);
    assert.deepEqual(orderRows.map((row) => row.productName).sort(), [...products].sort());
    for (const row of orderRows) {
      assert.equal(row.customerId, buyer.id);
      assert.equal(row.customerName, 'Checkout Customer');
      assert.equal(row.deliveryRecipient, deliveryRecipient);
      assert.equal(row.deliveryAddress, deliveryAddress);
      assert.deepEqual(row.invoice, { id: order.invoiceId, invoiceNumber: invoice.invoiceNumber });
    }
    // Starting from a single delivery row, the PDF still contains all lines of its order.
    const pdf = await downloadedInvoiceText(
      server()
        .get(`/api/staff/invoices/${orderRows[0].invoice.id}/pdf`)
        .set('Authorization', manager.authorization),
    );
    assert.ok(pdf.includes(invoice.invoiceNumber));
    assert.ok(pdf.includes(order.orderNumber));
    for (const product of fixtures.flatMap((fixture) => fixture.products)) {
      assert.equal(pdf.includes(product), products.includes(product), product);
    }
  }

  await prisma.profile.update({
    where: { id: buyer.id },
    data: { fullName: 'Updated Buyer Name', homeAddress: 'Changed profile address' },
  });
  const { DeliveriesService } = await import('../dist/deliveries/deliveries.service.js');
  const { delivery: updated } = await app
    .get(DeliveriesService, { strict: false })
    .updateStatus(BigInt(firstDelivery.id), 'in_transit');
  const refreshed = (await list()).find((row) => row.id === firstDelivery.id);
  for (const row of [updated, refreshed]) {
    assert.ok(row);
    assert.equal(row.customerName, 'Updated Buyer Name');
    assert.equal(row.deliveryRecipient, firstDelivery.deliveryRecipient);
    assert.equal(row.deliveryAddress, firstDelivery.deliveryAddress);
    assert.equal(row.status, 'in_transit');
    assert.deepEqual(row.invoice, firstDelivery.invoice);
  }
});

void test('a wishlist sale stays private and preserves its checkout, invoice and reporting totals', async () => {
  const buyer = await checkoutCustomer();
  const otherCustomer = await checkoutCustomer();
  const manager = await supportUser('sales_manager');
  const productName = 'Sales flow training ball';
  const productId = await checkoutProduct(productName, { price: '100.00' });
  await sql('UPDATE public.products SET cost = 40.00 WHERE id = $1', [
    productId,
  ]);

  const requestAs = (account, method, path) =>
    server()
      [method](`/api/${path}`)
      .set('Authorization', account.authorization);
  const notices = (account) =>
    requestAs(account, 'get', 'me/notifications/discounts');
  const { body: item } = await server()
    .get(`/api/products/${productId}`)
    .expect(200);
  assert.equal(item.price, 100);
  await requestAs(buyer, 'put', `me/wishlist/items/${productId}`).expect(200);
  assert.deepEqual((await notices(buyer).expect(200)).body, []);

  const applyDiscount = () =>
    requestAs(manager, 'post', 'staff/pricing/discount')
      .send({ productIds: [productId], discountRate: 20 })
      .expect(200);
  assert.equal((await applyDiscount()).body[0].salePrice, 80);
  const firstNotices = await notices(buyer).expect(200);
  assert.equal(firstNotices.headers['cache-control'], 'private, no-store');
  assert.equal(firstNotices.body.length, 1);
  const [notice] = firstNotices.body;
  assert.equal(String(notice.productId), productId);
  assert.equal(notice.body, 'Discounted price when sent: $80.00');

  await applyDiscount();
  assert.deepEqual((await notices(buyer).expect(200)).body, [notice]);
  assert.deepEqual((await notices(otherCustomer).expect(200)).body, []);
  await requestAs(
    otherCustomer,
    'patch',
    `me/notifications/discounts/${notice.id}/read`,
  ).expect(404);

  // The window spans the Istanbul date at checkout, even across midnight.
  const range = await one(`SELECT
    ((now() AT TIME ZONE 'Europe/Istanbul')::date - 1)::text AS "from",
    ((now() AT TIME ZONE 'Europe/Istanbul')::date + 1)::text AS "to"`);
  const report = (account) =>
    requestAs(account, 'get', 'staff/sales-analytics').query(range);
  const beforeSale = (await report(manager).expect(200)).body.totals;

  await cartAdd(buyer, productId, 2);
  const reviewedCart = await reviewedCartFor(buyer);
  assert.deepEqual(reviewedCart, {
    items: [{ productId, quantity: 2, lineTotalCents: 16000 }],
    totalCents: 17280,
  });
  const {
    body: { orderId, invoiceId },
  } = await checkout(buyer, reviewedCart).expect(201);
  assert.equal((await waitForInvoiceEmail(invoiceId)).emailStatus, 'sent');
  const paid = await one(
    `SELECT o.subtotal, o.tax_amount, o.total_amount, p.amount, i.unit_cost
       FROM public.orders o
       JOIN public.payments p ON p.order_id = o.id AND p.status = 'succeeded'
       JOIN public.order_items i ON i.order_id = o.id
      WHERE o.id = $1 AND i.product_id = $2`,
    [orderId, productId],
  );
  assert.deepEqual(paid, {
    subtotal: '160.00',
    tax_amount: '12.80',
    total_amount: '172.80',
    amount: '172.80',
    unit_cost: '40.00',
  });

  const invoicePath = `me/invoices/${invoiceId}`;
  const { body: invoice } = await requestAs(buyer, 'get', invoicePath).expect(
    200,
  );
  assert.equal(invoice.tax, 12.8);
  assert.equal(invoice.total, 172.8);
  const pdfText = await downloadedInvoiceText(
    requestAs(buyer, 'get', `${invoicePath}/pdf`),
  );
  assert.ok(pdfText.includes(invoice.invoiceNumber));
  assert.ok(pdfText.includes(productName));
  assert.match(pdfText, /^Tax \(8%\)\n\$12\.80\nTOTAL PAID\n\$172\.80$/m);

  await requestAs(otherCustomer, 'get', invoicePath).expect(404);
  await requestAs(otherCustomer, 'get', `${invoicePath}/pdf`).expect(404);
  await report(buyer).expect(403);

  const afterSale = (await report(manager).expect(200)).body;
  const cents = (value) => Math.round(Number(value) * 100);
  assert.deepEqual(
    ['revenue', 'cost', 'profit'].map(
      (field) => cents(afterSale.totals[field]) - cents(beforeSale[field]),
    ),
    [16000, 8000, 8000],
  );
  const { body: revised } = await requestAs(
    manager,
    'patch',
    `staff/pricing/${productId}`,
  )
    .send({ price: 125 })
    .expect(200);
  assert.equal(revised.salePrice, 100);
  assert.equal(
    (await server().get(`/api/products/${productId}`).expect(200)).body.price,
    100,
  );
  assert.deepEqual((await report(manager).expect(200)).body, afterSale);
  assert.deepEqual(
    (await requestAs(buyer, 'get', invoicePath).expect(200)).body,
    invoice,
  );
  assert.equal(
    await downloadedInvoiceText(requestAs(buyer, 'get', `${invoicePath}/pdf`)),
    pdfText,
  );
});

void test('two concurrent photo uploads compete for the last gallery slot', async () => {
  const id = await insertProduct({ name: 'Gallery', description: 'Test photo', price: '20' });
  const manager = await insertStaff('product_manager', 'gallery@example.invalid');
  const auth = `Bearer ${await tokenFor(manager)}`;
  const png = await sharp({
    create: { width: 20, height: 20, channels: 3, background: '#abc' },
  }).png().toBuffer();
  const upload = () =>
    server()
      .post(`/api/staff/products/${id}/images`)
      .set('Authorization', auth)
      .attach('file', png, 'photo.png')
      .then((response) => response);
  for (let i = 0; i < 9; i++) assert.equal((await upload()).status, 201);
  const responses = await whileRowIsLocked('products', id, () => [upload(), upload()]);
  assert.deepEqual(statuses(responses), [201, 400]);
  const images = await prisma.productImage.findMany({ where: { productId: BigInt(id) } });
  assert.equal(images.length, 10);
  assert.equal(images.filter((image) => image.isPrimary).length, 1);
});

void test('order photos survive gallery deletion and later uploads', async () => {
  const account = await checkoutCustomer();
  const id = await checkoutProduct('Order photo');
  const other = await checkoutProduct('No order photo');
  const manager = await insertStaff('product_manager', 'order-photo@example.invalid');
  const auth = `Bearer ${await tokenFor(manager)}`;
  const png = await sharp({
    create: { width: 40, height: 80, channels: 3, background: '#abc' },
  }).png().toBuffer();
  const upload = (product) =>
    server()
      .post(`/api/staff/products/${product}/images`)
      .set('Authorization', auth)
      .attach('file', png, 'photo.png')
      .expect(201);

  const { body: photo } = await upload(id);
  const { body: detail } = await server().get(`/api/products/${id}`).expect(200);
  assert.equal(detail.imageVariants.thumbWidth, 40);
  assert.equal(detail.imageVariants.cardWidth, 40);
  assert.equal(detail.imageVariants.fullWidth, 40);
  await cartAdd(account, id);
  await cartAdd(account, other);
  await checkout(account, await reviewedCartFor(account)).expect(201);
  await server()
    .delete(`/api/staff/products/${id}/images/${photo.id}`)
    .set('Authorization', auth)
    .expect(200);
  await upload(other);
  const { body: orders } = await server()
    .get('/api/me/orders')
    .set('Authorization', account.authorization)
    .expect(200);
  const [first, second] = orders[0].items;
  assert.equal(first.imageUrl, photo.fullUrl);
  assert.equal(second.imageUrl, null);
  await server().get(first.imageUrl).expect(200);
  await server().get(photo.cardUrl).expect(404);
  await server().get(photo.thumbUrl).expect(404);
});

// ---------------------------------------------------------------------------
// SCRUM-36 and SCRUM-37: the product manager's products, categories and stock
// ---------------------------------------------------------------------------

async function catalogueManager() {
  const id = await insertStaff(
    'product_manager',
    `pm-catalogue-${randomUUID()}@example.invalid`,
  );
  return `Bearer ${await tokenFor(id)}`;
}

function staffCatalogue(method, path, authorization, body) {
  const call = server()[method](`/api/staff/${path}`).set(
    'Authorization',
    authorization,
  );
  // `then` sends the request now, so several can be in flight together.
  return (body === undefined ? call : call.send(body)).then((response) => response);
}

const newProductBody = (categoryId, name, extra = {}) => ({
  sku: `SKU-${name}`,
  name,
  model: `MODEL-${name}`,
  serialNumber: `SN-${name}`,
  description: `${name} for the catalogue tests`,
  categoryId,
  stock: 5,
  price: 49.9,
  warrantyStatus: 'active',
  distributor: 'Rally Sports',
  ...extra,
});

void test('two managers taking stock at the same moment never push it below 0', async () => {
  const manager = await catalogueManager();
  const product = await insertProduct({
    name: 'Stock race product',
    description: 'stock',
    price: '10.00',
    stock_quantity: 3,
  });

  const taken = await Promise.all([
    staffCatalogue('patch', `products/${product}/stock`, manager, { change: -2 }),
    staffCatalogue('patch', `products/${product}/stock`, manager, { change: -2 }),
  ]);
  assert.deepEqual(statuses(taken), [200, 409]);
  assert.equal((await productStock(product)).stock_quantity, 1);

  const added = await staffCatalogue('patch', `products/${product}/stock`, manager, {
    change: 4,
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.stock, 5);

  const customerTry = await server()
    .patch(`/api/staff/products/${product}/stock`)
    .set('Authorization', `Bearer ${await tokenFor(customer.id)}`)
    .send({ change: -5 });
  assert.equal(customerTry.status, 403);
  assert.equal((await productStock(product)).stock_quantity, 5);
});

void test('stock changes respect sized variants, archived products and the integer limit', async () => {
  const manager = await catalogueManager();
  const product = await checkoutProduct('Catalogue stock limits product', {
    stock_quantity: 2_147_483_646,
  });
  const change = (amount) => staffCatalogue('patch', `products/${product}/stock`, manager, { change: amount });

  assert.equal((await change(2)).status, 409);
  assert.equal((await change(1)).body.stock, 2_147_483_647);
  await sql(
    `INSERT INTO public.product_variants (product_id, sku, color)
     VALUES ($1, 'Catalogue-color-only', 'Blue')`,
    [product],
  );
  assert.equal((await change(-1)).body.stock, 2_147_483_646);
  await sql(
    `INSERT INTO public.product_variants (product_id, sku, size, stock_quantity)
     VALUES ($1, 'Catalogue-sized', 'M', 2147483646)`,
    [product],
  );
  const sized = await change(-1);
  assert.equal(sized.status, 409);
  assert.match(sized.body.message, /sized variants/);
  assert.equal((await staffCatalogue('delete', `products/${product}`, manager)).status, 200);
  const archived = await change(1);
  assert.equal(archived.status, 409);
  assert.match(archived.body.message, /archived/);
  assert.equal((await productStock(product)).stock_quantity, 2_147_483_646);
});

void test('checkout and a manager cannot both take the last item', async () => {
  const manager = await catalogueManager();
  const buyer = await checkoutCustomer();
  const product = await checkoutProduct('Catalogue checkout stock race', {
    stock_quantity: 1,
  });
  await cartAdd(buyer, product);
  const reviewedCart = await reviewedCartFor(buyer);
  const [purchased, changed] = await whileRowIsLocked('products', product, () => [
    checkout(buyer, reviewedCart).then((response) => response),
    staffCatalogue('patch', `products/${product}/stock`, manager, { change: -1 }),
  ]);
  assert.deepEqual(statuses([purchased, changed]), purchased.status === 201 ? [201, 409] : [200, 409]);
  if (purchased.status === 201) await waitForInvoiceEmail(purchased.body.invoiceId);
  assert.equal((await productStock(product)).stock_quantity, 0);
});

void test('a manager adds a product with an optional cost, and archiving takes it out of the shop', async () => {
  const manager = await catalogueManager();
  for (const path of ['products', 'categories']) {
    const listing = await staffCatalogue('get', path, manager);
    assert.equal(listing.status, 200);
    assert.equal(listing.headers['cache-control'], 'private, no-store');
  }
  const freeSample = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(String(category), 'Catalogue zero cost product', { cost: 0 }),
  );
  assert.equal(freeSample.status, 201);
  assert.equal(freeSample.body.cost, 0);
  const stored = await one('SELECT cost::text FROM public.products WHERE id = $1', [
    freeSample.body.id,
  ]);
  assert.equal(stored.cost, '0.00');
  const withCost = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(String(category), 'Catalogue cost product', { cost: 20.25 }),
  );
  assert.equal(withCost.status, 201, JSON.stringify(withCost.body));
  const withoutCost = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(String(category), 'Catalogue no cost product'),
  );
  assert.equal(withoutCost.status, 201, JSON.stringify(withoutCost.body));

  const rows = await sql(
    `SELECT name, cost::text, warranty_term, is_active FROM public.products
     WHERE id = ANY($1::bigint[]) ORDER BY id`,
    [[withCost.body.id, withoutCost.body.id]],
  );
  assert.deepEqual(rows.rows, [
    { name: 'Catalogue cost product', cost: '20.25', warranty_term: '24 months', is_active: true },
    { name: 'Catalogue no cost product', cost: null, warranty_term: '24 months', is_active: true },
  ]);
  await server().get(`/api/products/${withCost.body.id}`).expect(200);

  const duplicate = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(String(category), 'Catalogue cost product'),
  );
  assert.equal(duplicate.status, 409);

  const archived = await staffCatalogue('delete', `products/${withCost.body.id}`, manager);
  assert.equal(archived.status, 200);
  await server().get(`/api/products/${withCost.body.id}`).expect(404);
  const shop = await server().get('/api/products').expect(200);
  assert.ok(!shop.body.some((item) => String(item.id) === String(withCost.body.id)));
  // The row stays for orders, reviews and invoices.
  assert.equal(
    (await one('SELECT is_active FROM public.products WHERE id = $1', [withCost.body.id]))
      .is_active,
    false,
  );
});

void test('a category with active products cannot be archived; an archived one leaves the shop', async () => {
  const manager = await catalogueManager();
  const created = await staffCatalogue('post', 'categories', manager, {
    name: 'Catalogue Cycling',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.slug, 'catalogue-cycling');
  const sameName = await staffCatalogue('post', 'categories', manager, {
    name: 'catalogue cycling',
  });
  assert.equal(sameName.status, 409);

  const bike = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(created.body.id, 'Catalogue bike'),
  );
  assert.equal(bike.status, 201, JSON.stringify(bike.body));
  assert.equal(
    (await staffCatalogue('delete', `categories/${created.body.id}`, manager)).status,
    409,
  );

  assert.equal(
    (await staffCatalogue('delete', `products/${bike.body.id}`, manager)).status,
    200,
  );
  const archived = await staffCatalogue('delete', `categories/${created.body.id}`, manager);
  assert.equal(archived.status, 200, JSON.stringify(archived.body));

  const shopCategories = await server().get('/api/categories').expect(200);
  assert.ok(!shopCategories.body.some((row) => row.slug === 'catalogue-cycling'));
  await server().get('/api/products?category=catalogue-cycling').expect(404);
  const late = await staffCatalogue(
    'post',
    'products',
    manager,
    newProductBody(created.body.id, 'Catalogue late bike'),
  );
  assert.equal(late.status, 409);
  const invalid = await staffCatalogue(
    'post', 'products', manager,
    newProductBody('9223372036854775808', 'Catalogue invalid category product'),
  );
  assert.equal(invalid.status, 400);
});

void test('archiving a category and adding a product to it at the same moment leave no product for sale in an archived category', async () => {
  const manager = await catalogueManager();
  const created = await staffCatalogue('post', 'categories', manager, {
    name: 'Catalogue Race',
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const [added, archived] = await whileRowIsLocked('categories', created.body.id, () => [
    staffCatalogue(
      'post',
      'products',
      manager,
      newProductBody(created.body.id, 'Catalogue race product'),
    ),
    staffCatalogue('delete', `categories/${created.body.id}`, manager),
  ]);

  // Whichever went first wins; the other is refused with 409.
  assert.deepEqual(
    [added.status, archived.status].sort((a, b) => a - b),
    added.status === 201 ? [201, 409] : [200, 409],
  );
  const { stranded } = await one(
    `SELECT count(*)::int AS stranded
     FROM public.products p JOIN public.categories c ON c.id = p.category_id
     WHERE c.id = $1 AND p.is_active AND NOT c.is_active`,
    [created.body.id],
  );
  assert.equal(stranded, 0);
});

// SCRUM-51 (Requirement 18): concurrency, lock ordering and race safety.
void test('five customers racing for two remaining items create exactly two orders and never oversell', async () => {
  const buyers = await Promise.all(
    Array.from({ length: 5 }, () => checkoutCustomer()),
  );
  const product = await checkoutProduct('Concurrency five-way stock race', {
    stock_quantity: 2,
  });
  for (const buyer of buyers) await cartAdd(buyer, product);
  const carts = await Promise.all(buyers.map((buyer) => reviewedCartFor(buyer)));
  const mailCount = invoiceEmails.length;

  const results = await whileRowIsLocked(
    'products',
    product,
    () =>
      buyers.map((buyer, index) =>
        checkout(buyer, carts[index]).then((response) => response),
      ),
    5,
  );

  assert.deepEqual(statuses(results), [201, 201, 409, 409, 409]);
  assert.deepEqual(await productStock(product), {
    stock_quantity: 0,
    popularity: 2,
  });
  for (const [index, response] of results.entries()) {
    const buyer = buyers[index];
    if (response.status === 201) {
      assert.deepEqual(await checkoutCounts(buyer), {
        orders: 1,
        items: 1,
        payments: 1,
        deliveries: 1,
        invoices: 1,
        cart_items: 0,
      });
      assert.equal(
        (await waitForInvoiceEmail(response.body.invoiceId)).emailStatus,
        'sent',
      );
    } else {
      assert.deepEqual(await checkoutCounts(buyer), {
        orders: 0,
        items: 0,
        payments: 0,
        deliveries: 0,
        invoices: 0,
        cart_items: 1,
      });
    }
  }
  assert.equal(invoiceEmails.length, mailCount + 2);
});

void test('opposite-order multi-item checkouts never deadlock and roll back earlier lines on shortage', async () => {
  const [first, second] = [
    await checkoutProduct('Concurrency opposite order A', { stock_quantity: 2 }),
    await checkoutProduct('Concurrency opposite order B', { stock_quantity: 2 }),
  ].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const [buyerA, buyerB] = await Promise.all([
    checkoutCustomer(),
    checkoutCustomer(),
  ]);
  await cartAdd(buyerA, first);
  await cartAdd(buyerA, second);
  await cartAdd(buyerB, second);
  await cartAdd(buyerB, first);
  const [cartA, cartB] = await Promise.all([
    reviewedCartFor(buyerA),
    reviewedCartFor(buyerB),
  ]);

  const bothOk = await whileRowIsLocked('products', first, () => [
    checkout(buyerA, cartA).then((response) => response),
    checkout(buyerB, cartB).then((response) => response),
  ]);
  assert.deepEqual(statuses(bothOk), [201, 201]);
  for (const response of bothOk) {
    assert.equal(
      (await waitForInvoiceEmail(response.body.invoiceId)).emailStatus,
      'sent',
    );
  }
  assert.deepEqual(await productStock(first), {
    stock_quantity: 0,
    popularity: 2,
  });
  assert.deepEqual(await productStock(second), {
    stock_quantity: 0,
    popularity: 2,
  });

  // Shortage on the higher-id product rolls back the decrement on the lower-id one.
  const [alpha, beta] = [
    await checkoutProduct('Concurrency partial rollback A', { stock_quantity: 2 }),
    await checkoutProduct('Concurrency partial rollback B', { stock_quantity: 1 }),
  ].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const [buyerC, buyerD] = await Promise.all([
    checkoutCustomer(),
    checkoutCustomer(),
  ]);
  await cartAdd(buyerC, alpha);
  await cartAdd(buyerC, beta);
  await cartAdd(buyerD, beta);
  await cartAdd(buyerD, alpha);
  const [cartC, cartD] = await Promise.all([
    reviewedCartFor(buyerC),
    reviewedCartFor(buyerD),
  ]);

  const contested = await whileRowIsLocked('products', alpha, () => [
    checkout(buyerC, cartC).then((response) => response),
    checkout(buyerD, cartD).then((response) => response),
  ]);
  assert.deepEqual(statuses(contested), [201, 409]);
  const winner = contested[0].status === 201 ? buyerC : buyerD;
  const loser = winner === buyerC ? buyerD : buyerC;
  const winningBody = contested.find((response) => response.status === 201).body;
  assert.equal(
    (await waitForInvoiceEmail(winningBody.invoiceId)).emailStatus,
    'sent',
  );
  assert.deepEqual(await checkoutCounts(winner), {
    orders: 1,
    items: 2,
    payments: 1,
    deliveries: 2,
    invoices: 1,
    cart_items: 0,
  });
  assert.deepEqual(await checkoutCounts(loser), {
    orders: 0,
    items: 0,
    payments: 0,
    deliveries: 0,
    invoices: 0,
    cart_items: 2,
  });
  assert.deepEqual(await productStock(alpha), {
    stock_quantity: 1,
    popularity: 1,
  });
  assert.deepEqual(await productStock(beta), {
    stock_quantity: 0,
    popularity: 1,
  });
});

void test('bulk pricing discounts lock products in ascending id order without deadlocking with checkout or each other', async () => {
  const manager = await supportUser('sales_manager');
  const buyer = await checkoutCustomer();
  const [first, second] = [
    await checkoutProduct('Concurrency pricing race A', {
      price: '100.00',
      stock_quantity: 5,
    }),
    await checkoutProduct('Concurrency pricing race B', {
      price: '100.00',
      stock_quantity: 5,
    }),
  ].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  // Move the lower-id row's live tuple behind the higher-id row in the heap so
  // an unlocked seq-scan UPDATE would visit them in reverse id order.
  await sql(
    'UPDATE public.products SET description = description WHERE id = $1',
    [first],
  );

  await cartAdd(buyer, second);
  await cartAdd(buyer, first);
  const reviewedCart = await reviewedCartFor(buyer);

  const [checkoutRes, discountRes] = await whileRowIsLocked(
    'products',
    first,
    () => [
      checkout(buyer, reviewedCart).then((response) => response),
      server()
        .post('/api/staff/pricing/discount')
        .set('Authorization', manager.authorization)
        .send({ productIds: [second, first], discountRate: 25 })
        .then((response) => response),
    ],
  );

  assert.equal(discountRes.status, 200, JSON.stringify(discountRes.body));
  assert.ok(
    checkoutRes.status === 201 || checkoutRes.status === 409,
    `expected 201 or 409, got ${checkoutRes.status}: ${JSON.stringify(checkoutRes.body)}`,
  );
  if (checkoutRes.status === 201) {
    assert.equal(
      (await waitForInvoiceEmail(checkoutRes.body.invoiceId)).emailStatus,
      'sent',
    );
    assert.deepEqual(await checkoutCounts(buyer), {
      orders: 1,
      items: 2,
      payments: 1,
      deliveries: 2,
      invoices: 1,
      cart_items: 0,
    });
    assert.deepEqual(await productStock(first), {
      stock_quantity: 4,
      popularity: 1,
    });
    assert.deepEqual(await productStock(second), {
      stock_quantity: 4,
      popularity: 1,
    });
    const paid = await sql(
      `SELECT unit_price_paid::text FROM public.order_items
       WHERE order_id = $1 ORDER BY product_id`,
      [checkoutRes.body.orderId],
    );
    assert.deepEqual(paid.rows, [
      { unit_price_paid: '100.00' },
      { unit_price_paid: '100.00' },
    ]);
  } else {
    assert.match(checkoutRes.body.message, /cart or prices have changed/i);
    assert.deepEqual(await checkoutCounts(buyer), {
      orders: 0,
      items: 0,
      payments: 0,
      deliveries: 0,
      invoices: 0,
      cart_items: 2,
    });
    assert.deepEqual(await productStock(first), {
      stock_quantity: 5,
      popularity: 0,
    });
    assert.deepEqual(await productStock(second), {
      stock_quantity: 5,
      popularity: 0,
    });
  }
  const afterPricing = await sql(
    'SELECT discount_rate::text FROM public.products WHERE id = ANY($1::bigint[]) ORDER BY id',
    [[first, second]],
  );
  assert.deepEqual(afterPricing.rows, [
    { discount_rate: '25.00' },
    { discount_rate: '25.00' },
  ]);

  // Two overlapping reversed bulk discounts serialize cleanly with no torn rates.
  const overlapping = await whileRowIsLocked('products', first, () => [
    server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', manager.authorization)
      .send({ productIds: [first, second], discountRate: 10 })
      .then((response) => response),
    server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', manager.authorization)
      .send({ productIds: [second, first], discountRate: 20 })
      .then((response) => response),
  ]);
  assert.deepEqual(statuses(overlapping), [200, 200]);
  const finalRates = (
    await sql(
      'SELECT discount_rate::text FROM public.products WHERE id = ANY($1::bigint[]) ORDER BY id',
      [[first, second]],
    )
  ).rows.map((row) => row.discount_rate);
  assert.equal(finalRates[0], finalRates[1]);
  assert.ok(finalRates[0] === '10.00' || finalRates[0] === '20.00');
});

void test('checkout and archiving the same product serialize cleanly without inconsistent stock', async () => {
  const manager = await catalogueManager();
  const buyer = await checkoutCustomer();
  const product = await checkoutProduct('Concurrency archive race product', {
    stock_quantity: 2,
  });
  await cartAdd(buyer, product);
  const reviewedCart = await reviewedCartFor(buyer);

  const [checkoutRes, archiveRes] = await whileRowIsLocked(
    'products',
    product,
    () => [
      checkout(buyer, reviewedCart).then((response) => response),
      staffCatalogue('delete', `products/${product}`, manager),
    ],
  );

  assert.equal(archiveRes.status, 200);
  assert.ok(checkoutRes.status === 201 || checkoutRes.status === 409);
  const row = await one(
    'SELECT is_active, stock_quantity, popularity FROM public.products WHERE id = $1',
    [product],
  );
  assert.equal(row.is_active, false);
  if (checkoutRes.status === 201) {
    assert.equal(
      (await waitForInvoiceEmail(checkoutRes.body.invoiceId)).emailStatus,
      'sent',
    );
    assert.equal(row.stock_quantity, 1);
    assert.equal(row.popularity, 1);
    assert.equal((await checkoutCounts(buyer)).orders, 1);
  } else {
    assert.equal(row.stock_quantity, 2);
    assert.equal(row.popularity, 0);
    assert.equal((await checkoutCounts(buyer)).orders, 0);
  }
});

void test('checkout and a concurrent cart edit from another tab serialize on the cart row', async () => {
  const buyer = await checkoutCustomer();
  const product = await checkoutProduct('Concurrency cart vs checkout product', {
    stock_quantity: 5,
  });
  await cartAdd(buyer, product, 1);
  const reviewedCart = await reviewedCartFor(buyer);
  const { id: cartId } = await one(
    'SELECT id FROM public.carts WHERE user_id = $1',
    [buyer.id],
  );

  const [checkoutRes, cartRes] = await whileRowIsLocked(
    'carts',
    cartId,
    () => [
      checkout(buyer, reviewedCart).then((response) => response),
      server()
        .post('/api/me/cart/items')
        .set('Authorization', buyer.authorization)
        .send({ productId: product, quantity: 1 })
        .then((response) => response),
    ],
  );

  assert.equal(cartRes.status, 201);
  assert.ok(checkoutRes.status === 201 || checkoutRes.status === 409);
  const { body: finalCart } = await server()
    .get('/api/me/cart')
    .set('Authorization', buyer.authorization)
    .expect(200);
  if (checkoutRes.status === 201) {
    assert.equal(
      (await waitForInvoiceEmail(checkoutRes.body.invoiceId)).emailStatus,
      'sent',
    );
    assert.deepEqual(await checkoutCounts(buyer), {
      orders: 1,
      items: 1,
      payments: 1,
      deliveries: 1,
      invoices: 1,
      cart_items: 1,
    });
    assert.deepEqual(await productStock(product), {
      stock_quantity: 4,
      popularity: 1,
    });
    assert.equal(finalCart.items[0]?.quantity, 1);
  } else {
    assert.match(checkoutRes.body.message, /cart or prices have changed/i);
    assert.deepEqual(await checkoutCounts(buyer), {
      orders: 0,
      items: 0,
      payments: 0,
      deliveries: 0,
      invoices: 0,
      cart_items: 1,
    });
    assert.deepEqual(await productStock(product), {
      stock_quantity: 5,
      popularity: 0,
    });
    assert.equal(finalCart.items[0]?.quantity, 2);
  }
});

void test('concurrent duplicate product identifiers and category names create one row and answer 409', async () => {
  const [managerA, managerB] = await Promise.all([
    catalogueManager(),
    catalogueManager(),
  ]);

  const sharedSku = `RLY-RACE-SKU-${randomUUID().slice(0, 8)}`;
  const skuRace = await Promise.all([
    staffCatalogue(
      'post',
      'products',
      managerA,
      newProductBody(String(category), 'Race SKU product A', {
        sku: sharedSku,
        serialNumber: `SN-A-${randomUUID().slice(0, 8)}`,
      }),
    ),
    staffCatalogue(
      'post',
      'products',
      managerB,
      newProductBody(String(category), 'Race SKU product B', {
        sku: sharedSku,
        serialNumber: `SN-B-${randomUUID().slice(0, 8)}`,
      }),
    ),
  ]);
  assert.deepEqual(statuses(skuRace), [201, 409]);
  assert.equal(
    Number(
      (await one('SELECT count(*) FROM public.products WHERE sku = $1', [sharedSku]))
        .count,
    ),
    1,
  );

  const sharedSerial = `SN-RACE-${randomUUID().slice(0, 8)}`;
  const serialRace = await Promise.all([
    staffCatalogue(
      'post',
      'products',
      managerA,
      newProductBody(String(category), 'Race serial product A', {
        sku: `RLY-SA-${randomUUID().slice(0, 8)}`,
        serialNumber: sharedSerial,
      }),
    ),
    staffCatalogue(
      'post',
      'products',
      managerB,
      newProductBody(String(category), 'Race serial product B', {
        sku: `RLY-SB-${randomUUID().slice(0, 8)}`,
        serialNumber: sharedSerial,
      }),
    ),
  ]);
  assert.deepEqual(statuses(serialRace), [201, 409]);
  assert.equal(
    Number(
      (
        await one(
          'SELECT count(*) FROM public.products WHERE serial_number = $1',
          [sharedSerial],
        )
      ).count,
    ),
    1,
  );

  const categoryRace = await Promise.all([
    staffCatalogue('post', 'categories', managerA, {
      name: 'Concurrency Tennis',
    }),
    staffCatalogue('post', 'categories', managerB, {
      name: 'concurrency tennis',
    }),
  ]);
  assert.deepEqual(statuses(categoryRace), [201, 409]);
  assert.equal(
    Number(
      (
        await one('SELECT count(*) FROM public.categories WHERE slug = $1', [
          'concurrency-tennis',
        ])
      ).count,
    ),
    1,
  );
});

// SCRUM-44. Cancelling an order while it is processing.

const cancelOrder = (account, orderId) =>
  server()
    .post(`/api/me/orders/${orderId}/cancel`)
    .set('Authorization', account.authorization);

async function waitForOrderEmail(notificationId) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const row = await one(
      'SELECT emailed_at FROM public.notifications WHERE id = $1',
      [notificationId],
    );
    if (row.emailed_at) return row.emailed_at;
    await delay(20);
  }
  assert.fail(`Notification ${notificationId} was never emailed.`);
}

void test('a customer cancels a processing order: stock, popularity, deliveries and payment change together and the invoice stays', async () => {
  const buyer = await checkoutCustomer();
  const stranger = await checkoutCustomer();
  const manager = await supportUser('sales_manager');
  const first = await checkoutProduct('Cancel ball', { stock_quantity: 5 });
  const second = await checkoutProduct('Cancel bag', { stock_quantity: 5 });
  await cartAdd(buyer, first, 2);
  const { order, deliveries } = await purchaseReviewItems(buyer, [second]);
  assert.equal(deliveries.length, 2);
  assert.deepEqual(await productStock(first), { stock_quantity: 3, popularity: 2 });
  assert.deepEqual(await productStock(second), { stock_quantity: 4, popularity: 1 });

  await cancelOrder(stranger, order.orderId).expect(404);
  await cancelOrder(manager, order.orderId).expect(403);

  const { body } = await cancelOrder(buyer, order.orderId).expect(200);
  const saved = await one(
    'SELECT status, cancelled_at, total_amount FROM public.orders WHERE id = $1',
    [order.orderId],
  );
  assert.equal(saved.status, 'cancelled');
  assert.ok(saved.cancelled_at);
  assert.equal(body.status, 'cancelled');
  assert.equal(body.refundedAmount, Number(saved.total_amount));
  assert.equal(body.paymentStatus, 'refunded');
  assert.deepEqual(
    (
      await sql('SELECT status FROM public.deliveries WHERE order_id = $1', [
        order.orderId,
      ])
    ).rows.map(({ status }) => status),
    ['cancelled', 'cancelled'],
  );
  assert.deepEqual(await productStock(first), { stock_quantity: 5, popularity: 0 });
  assert.deepEqual(await productStock(second), { stock_quantity: 5, popularity: 0 });
  const payments = await sql(
    'SELECT status FROM public.payments WHERE order_id = $1',
    [order.orderId],
  );
  assert.deepEqual(payments.rows, [{ status: 'refunded' }]);
  assert.equal(
    (await one('SELECT count(*)::int AS n FROM public.refunds WHERE order_id = $1', [order.orderId])).n,
    0,
    'a cancel creates no refund row',
  );

  const notification = await one(
    `SELECT id, type, body FROM public.notifications
     WHERE order_id = $1 AND user_id = $2`,
    [order.orderId, buyer.id],
  );
  assert.equal(notification.type, 'order');
  await waitForOrderEmail(notification.id);
  const sent = orderEmails.filter(({ to }) => to === buyer.email);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, `Your RALLY order ${order.orderNumber} has been cancelled`);
  assert.ok(sent[0].text.includes(`Total: $${Number(saved.total_amount).toFixed(2)}`));
  assert.ok(sent[0].html.includes(`$${Number(saved.total_amount).toFixed(2)}`));

  // The history shows the cancel and no longer offers it.
  const [entry] = await orderHistory(buyer);
  assert.equal(entry.status, 'cancelled');
  assert.equal(entry.cancellable, false);

  // The invoice keeps its card details and still lists for staff.
  const invoice = await server()
    .get(`/api/me/invoices/${order.invoiceId}`)
    .set('Authorization', buyer.authorization)
    .expect(200);
  assert.equal(invoice.body.status, 'cancelled');
  assert.equal(invoice.body.payment.cardLast4, '4242');
  // The list reads the currency from the refunded payment; USD would also be its fallback.
  await sql("UPDATE public.payments SET currency = 'EUR' WHERE order_id = $1", [
    order.orderId,
  ]);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const listed = await server()
    .get(`/api/staff/invoices?startDate=${today}&endDate=${today}`)
    .set('Authorization', manager.authorization)
    .expect(200);
  assert.equal(
    listed.body.find(({ id }) => id === order.invoiceId)?.currency,
    'EUR',
  );

  // A second cancel changes nothing.
  await cancelOrder(buyer, order.orderId).expect(409);
  assert.deepEqual(await productStock(first), { stock_quantity: 5, popularity: 0 });
});

/** Gives a product one row per size; the trigger keeps the product total equal to their sum. */
async function addSizes(productId, stockBySize) {
  const sizes = {};
  for (const [size, stock] of Object.entries(stockBySize)) {
    const { id } = await one(
      `INSERT INTO public.product_variants (product_id, sku, size, stock_quantity)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [productId, `SIZE-${productId}-${size}`, size, stock],
    );
    sizes[size] = id;
  }
  return sizes;
}

/** The stock of every size, read through the same API as the product page, and the total. */
async function sizeStock(productId) {
  const { body } = await server().get(`/api/products/${productId}`).expect(200);
  return {
    total: body.stock,
    ...Object.fromEntries(body.sizes.map(({ size, stock }) => [size, stock])),
  };
}

// SCRUM-114. The pair goes back to the size that was bought, not only to the product total.
void test('a cancelled order puts each pair back in the size that was bought', async () => {
  const buyer = await checkoutCustomer();
  const shoe = await checkoutProduct('Sized cancel shoe', { stock_quantity: 0 });
  const sizes = await addSizes(shoe, { 41: 4, 42: 1 });
  const ball = await checkoutProduct('One-size cancel ball', { stock_quantity: 5 });
  await cartAdd(buyer, shoe, 2, sizes[41]);
  await cartAdd(buyer, shoe, 1, sizes[42]);
  const { order } = await purchaseReviewItems(buyer, [ball]);
  assert.deepEqual(await sizeStock(shoe), { total: 2, 41: 2, 42: 0 });
  assert.deepEqual(await productStock(shoe), { stock_quantity: 2, popularity: 3 });

  await cancelOrder(buyer, order.orderId).expect(200);
  assert.deepEqual(await sizeStock(shoe), { total: 5, 41: 4, 42: 1 });
  const notice = await one('SELECT id FROM public.notifications WHERE order_id = $1', [order.orderId]);
  await waitForOrderEmail(notice.id);
  const { text } = orderEmails.find(({ to }) => to === buyer.email);
  assert.ok(text.includes('Sized cancel shoe (size 41) × 2'));
  assert.ok(text.includes('Sized cancel shoe (size 42) × 1'));
  assert.ok(text.includes('One-size cancel ball × 1'));
  assert.deepEqual(await productStock(shoe), { stock_quantity: 5, popularity: 0 });
  assert.deepEqual(await productStock(ball), { stock_quantity: 5, popularity: 0 });

  // The last 42 can be bought again.
  await cartAdd(buyer, shoe, 1, sizes[42]);
  await purchaseReviewItems(buyer, []);
  assert.deepEqual(await sizeStock(shoe), { total: 4, 41: 4, 42: 0 });
});

void test('cancelling an order from before the product had sizes puts the units in the middle size', async () => {
  const buyer = await checkoutCustomer();
  const shoe = await checkoutProduct('Shoe sized after the order', { stock_quantity: 5 });
  await cartAdd(buyer, shoe, 2);
  const { order } = await purchaseReviewItems(buyer, []);
  await addSizes(shoe, { 40: 1, 41: 1, 42: 1 });

  await cancelOrder(buyer, order.orderId).expect(200);
  assert.deepEqual(await sizeStock(shoe), { total: 5, 40: 1, 41: 3, 42: 1 });
  assert.deepEqual(await productStock(shoe), { stock_quantity: 5, popularity: 0 });
});

void test('cancelling an order while another customer buys the same size loses no pair', async () => {
  for (const round of [1, 2, 3]) {
    const first = await checkoutCustomer();
    const second = await checkoutCustomer();
    const shoe = await checkoutProduct(`Sized cancel race ${round}`, { stock_quantity: 0 });
    const sizes = await addSizes(shoe, { 41: 4, 42: 2 });
    await cartAdd(first, shoe, 1, sizes[42]);
    const { order } = await purchaseReviewItems(first, []);
    await cartAdd(second, shoe, 1, sizes[42]);
    const cart = await reviewedCartFor(second);

    const [cancelled, bought] = await Promise.all([
      cancelOrder(first, order.orderId),
      checkout(second, cart),
    ]);
    assert.deepEqual([cancelled.status, bought.status], [200, 201]);
    assert.deepEqual(await sizeStock(shoe), { total: 5, 41: 4, 42: 1 });
    assert.deepEqual(await productStock(shoe), { stock_quantity: 5, popularity: 1 });
  }
});

void test('a cancel and a product manager\'s in-transit update at the same moment: exactly one wins and the data agree', async () => {
  const productManager = await insertStaff('product_manager', 'pm-cancel@example.invalid');
  const pmAuth = `Bearer ${await tokenFor(productManager)}`;
  for (const round of [1, 2, 3]) {
    const buyer = await checkoutCustomer();
    const product = await checkoutProduct(`Race cancel ${round}`, { stock_quantity: 4 });
    const { order, deliveries } = await purchaseReviewItems(buyer, [product]);
    const [delivery] = deliveries;

    // `then` sends each request now, so both are in flight together.
    const responses = await whileRowIsLocked('orders', order.orderId, () => [
      cancelOrder(buyer, order.orderId).then((response) => response),
      server()
        .patch(`/api/staff/deliveries/${delivery.id}`)
        .set('Authorization', pmAuth)
        .send({ status: 'in_transit' })
        .then((response) => response),
    ]);
    assert.deepEqual(statuses(responses), [200, 409]);

    const saved = await one('SELECT status FROM public.orders WHERE id = $1', [order.orderId]);
    const row = await one('SELECT status FROM public.deliveries WHERE id = $1', [delivery.id]);
    const payment = await one('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId]);
    const stock = await productStock(product);
    if (responses[0].status === 200) {
      assert.deepEqual(
        [saved.status, row.status, payment.status, stock.stock_quantity, stock.popularity],
        ['cancelled', 'cancelled', 'refunded', 4, 0],
      );
    } else {
      assert.deepEqual(
        [saved.status, row.status, payment.status, stock.stock_quantity, stock.popularity],
        ['in_transit', 'in_transit', 'succeeded', 3, 1],
      );
    }
  }
});

void test('a failed attempt before the succeeded payment: the cancel refunds the succeeded one and answers refunded', async () => {
  const buyer = await checkoutCustomer();
  const product = await checkoutProduct('Retried payment cancel', { stock_quantity: 5 });
  const { order } = await purchaseReviewItems(buyer, [product]);
  // The checkout payment becomes a failed first attempt with another card, and a second,
  // succeeded attempt follows it (transaction_ref is unique, so the copy leaves it empty).
  await sql(
    `UPDATE public.payments SET status = 'failed', card_brand = 'Visa', card_last4 = '0002'
     WHERE order_id = $1`,
    [order.orderId],
  );
  await sql(
    `INSERT INTO public.payments
       (order_id, status, amount, currency, card_brand, card_last4, transaction_ref, processed_at)
     SELECT order_id, 'succeeded', amount, currency, 'Mastercard', '4444', NULL, processed_at
     FROM public.payments WHERE order_id = $1`,
    [order.orderId],
  );

  const { body } = await cancelOrder(buyer, order.orderId).expect(200);
  const saved = await one('SELECT total_amount FROM public.orders WHERE id = $1', [order.orderId]);
  assert.equal(body.refundedAmount, Number(saved.total_amount));
  assert.equal(body.paymentStatus, 'refunded');
  const payments = await sql(
    'SELECT status FROM public.payments WHERE order_id = $1 ORDER BY id',
    [order.orderId],
  );
  assert.deepEqual(payments.rows.map(({ status }) => status), ['failed', 'refunded']);
  assert.deepEqual(await productStock(product), { stock_quantity: 5, popularity: 0 });

  // The email shows only the card that was refunded, never the failed attempt's card.
  const notification = await one(
    'SELECT id FROM public.notifications WHERE order_id = $1 AND user_id = $2',
    [order.orderId, buyer.id],
  );
  await waitForOrderEmail(notification.id);
  const sent = orderEmails.filter(({ to }) => to === buyer.email);
  assert.equal(sent.length, 1);
  for (const body of [sent[0].text, sent[0].html]) {
    assert.ok(body.includes('Mastercard **** **** **** 4444'));
    assert.ok(!body.includes('Visa'));
    assert.ok(!body.includes('**** 0002'));
  }
});

for (const [mismatch, changePayment, correctPayment] of [
  [
    'smaller than the order total',
    'UPDATE public.payments SET amount = 5 WHERE order_id = $1',
    `UPDATE public.payments SET amount =
       (SELECT total_amount FROM public.orders WHERE id = $1) WHERE order_id = $1`,
  ],
  [
    'taken twice',
    // transaction_ref is unique, so the second payment leaves it empty.
    `INSERT INTO public.payments
       (order_id, status, amount, currency, card_brand, card_last4, transaction_ref, processed_at)
     SELECT order_id, status, amount, currency, card_brand, card_last4, NULL, processed_at
     FROM public.payments WHERE order_id = $1`,
    'DELETE FROM public.payments WHERE order_id = $1 AND transaction_ref IS NULL',
  ],
]) {
  void test(`a processing order whose payment was ${mismatch} is not cancelled until the payment is corrected`, async () => {
    const buyer = await checkoutCustomer();
    const product = await checkoutProduct(`Mismatched cancel ${mismatch}`, { stock_quantity: 5 });
    const { order } = await purchaseReviewItems(buyer, [product]);
    await sql(changePayment, [order.orderId]);

    const snapshot = async () => ({
      order: await one('SELECT status, cancelled_at FROM public.orders WHERE id = $1', [order.orderId]),
      deliveries: (await sql('SELECT status FROM public.deliveries WHERE order_id = $1', [order.orderId])).rows,
      payments: (
        await sql('SELECT status, amount FROM public.payments WHERE order_id = $1 ORDER BY id', [order.orderId])
      ).rows,
      stock: await productStock(product),
      notifications: (
        await one('SELECT count(*)::int AS n FROM public.notifications WHERE order_id = $1', [order.orderId])
      ).n,
    });
    const before = await snapshot();
    assert.equal(before.order.status, 'processing');
    assert.deepEqual(before.stock, { stock_quantity: 4, popularity: 1 });
    assert.ok(before.payments.every(({ status }) => status === 'succeeded'));

    const refused = await cancelOrder(buyer, order.orderId).expect(409);
    assert.equal(
      refused.body.message,
      'This order cannot be cancelled online because its payment needs to be checked first. Please contact support.',
    );
    assert.deepEqual(await snapshot(), before);
    assert.equal(orderEmails.filter(({ to }) => to === buyer.email).length, 0);

    // Once the payment is corrected the same order is cancelled and refunded in full.
    await sql(correctPayment, [order.orderId]);
    const { body } = await cancelOrder(buyer, order.orderId).expect(200);
    const { total_amount: total } = await one('SELECT total_amount FROM public.orders WHERE id = $1', [
      order.orderId,
    ]);
    assert.equal(body.refundedAmount, Number(total));
    assert.equal(body.paymentStatus, 'refunded');
    assert.deepEqual(await productStock(product), { stock_quantity: 5, popularity: 0 });
  });
}

for (const [breakage, breakPayment] of [
  ['failed', "UPDATE public.payments SET status = 'failed' WHERE order_id = $1"],
  ['missing', 'DELETE FROM public.payments WHERE order_id = $1'],
]) {
  void test(`a processing order whose payment is ${breakage} is cancelled without claiming a refund`, async () => {
    const buyer = await checkoutCustomer();
    const product = await checkoutProduct(`Unpaid cancel ${breakage}`, { stock_quantity: 5 });
    const { order } = await purchaseReviewItems(buyer, [product]);
    assert.deepEqual(await productStock(product), { stock_quantity: 4, popularity: 1 });
    await sql(breakPayment, [order.orderId]);

    const { body } = await cancelOrder(buyer, order.orderId).expect(200);
    assert.equal(body.status, 'cancelled');
    assert.equal(body.refundedAmount, 0);
    assert.deepEqual(await productStock(product), { stock_quantity: 5, popularity: 0 });
    const payments = await sql('SELECT status FROM public.payments WHERE order_id = $1', [
      order.orderId,
    ]);
    assert.deepEqual(payments.rows, breakage === 'failed' ? [{ status: 'failed' }] : []);

    const nothingRefunded = 'Nothing was refunded because this order has no payment to refund.';
    const notification = await one(
      'SELECT id, body FROM public.notifications WHERE order_id = $1 AND user_id = $2',
      [order.orderId, buyer.id],
    );
    assert.ok(notification.body.includes(nothingRefunded));
    assert.ok(!notification.body.includes('Refunded amount'));
    await waitForOrderEmail(notification.id);
    const sent = orderEmails.filter(({ to }) => to === buyer.email);
    assert.equal(sent.length, 1);
    // The email has no REFUND block and does not mention a refund at all.
    assert.ok(sent[0].text.replace(/\s+/g, ' ').includes('Nothing was shipped.'));
    assert.doesNotMatch(sent[0].text, /refund/i);
    assert.doesNotMatch(sent[0].html, /refund/i);
  });
}

// SCRUM-45. Return requests for delivered products within 30 days.

const askReturn = (account, orderId, items, reason = 'It does not fit') =>
  server()
    .post(`/api/me/orders/${orderId}/returns`)
    .set('Authorization', account.authorization)
    .send({
      items: items.map(([orderItemId, quantity]) => ({
        orderItemId: String(orderItemId),
        quantity,
      })),
      reason,
    });

/** Buys `quantity` of a new product and has a product manager deliver it. */
async function deliveredPurchase(name, quantity, options = {}) {
  const buyer = await checkoutCustomer();
  const productId = await checkoutProduct(name, { stock_quantity: 10, ...options });
  await cartAdd(buyer, productId, quantity);
  const { order, deliveries } = await purchaseReviewItems(buyer, []);
  const manager = await insertStaff('product_manager', `${randomUUID()}@example.invalid`);
  await deliverReviewItem(`Bearer ${await tokenFor(manager)}`, deliveries[0].id);
  return { buyer, productId, order, orderItemId: deliveries[0].orderItemId };
}

const backdateOrder = (orderId, days) =>
  sql(
    `UPDATE public.orders SET created_at = now() - make_interval(days => $2::int)
     WHERE id = $1`,
    [orderId, days],
  );

void test('a delivered item can be returned within 30 days and each unit only once', async () => {
  const buyer = await checkoutCustomer();
  const productId = await checkoutProduct('Return shoe', { stock_quantity: 10 });
  await cartAdd(buyer, productId, 2);
  const { order, deliveries } = await purchaseReviewItems(buyer, []);
  const [delivery] = deliveries;

  // Not delivered yet.
  await askReturn(buyer, order.orderId, [[delivery.orderItemId, 1]]).expect(409);
  const manager = await insertStaff('product_manager', 'pm-return@example.invalid');
  await deliverReviewItem(`Bearer ${await tokenFor(manager)}`, delivery.id);

  let [entry] = await orderHistory(buyer);
  assert.equal(entry.items[0].returnableQuantity, 2);

  // Day 31 after purchase: closed. Day 29: open.
  await backdateOrder(order.orderId, 31);
  const late = await askReturn(buyer, order.orderId, [[delivery.orderItemId, 1]]).expect(409);
  assert.match(late.body.message, /^Returns for this order closed on /);
  [entry] = await orderHistory(buyer);
  assert.equal(entry.items[0].returnableQuantity, 0);

  await backdateOrder(order.orderId, 29);
  const { body: created } = await askReturn(buyer, order.orderId, [
    [delivery.orderItemId, 1],
  ]).expect(201);
  assert.equal(created.status, 'requested');
  assert.match(created.returnNumber, /^RET-[0-9A-F]{16}$/);
  // $20.00 paid + 8% tax.
  assert.deepEqual(
    [created.itemsTotal, created.taxTotal, created.refundAmount],
    [20, 1.6, 21.6],
  );

  const { body: mine } = await server()
    .get('/api/me/returns')
    .set('Authorization', buyer.authorization)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  assert.deepEqual(mine.map(({ id }) => id), [created.id]);
  [entry] = await orderHistory(buyer);
  assert.equal(entry.items[0].returnableQuantity, 1);
  assert.deepEqual(
    entry.items[0].returns.map(({ returnNumber, status, quantity }) => [
      returnNumber,
      status,
      quantity,
    ]),
    [[created.returnNumber, 'requested', 1]],
  );

  await askReturn(buyer, order.orderId, [[delivery.orderItemId, 2]]).expect(409);
  const stranger = await checkoutCustomer();
  await askReturn(stranger, order.orderId, [[delivery.orderItemId, 1]]).expect(404);
  // A return request does not touch stock or popularity.
  assert.deepEqual(await productStock(productId), { stock_quantity: 8, popularity: 2 });
});

void test('return requests for the same order at the same moment never return more than was bought', async () => {
  const { buyer, order, orderItemId } = await deliveredPurchase('Return race bottle', 2);

  // `then` sends each request now, so all three are in flight together.
  const responses = await whileRowIsLocked('orders', order.orderId, () =>
    [1, 2, 3].map(() =>
      askReturn(buyer, order.orderId, [[orderItemId, 1]]).then((response) => response),
    ),
  );
  assert.deepEqual(statuses(responses), [201, 201, 409]);
  const { units } = await one(
    `SELECT sum(ri.quantity)::int AS units
     FROM public.return_items ri JOIN public.return_requests rr ON rr.id = ri.return_request_id
     WHERE rr.order_id = $1`,
    [order.orderId],
  );
  assert.equal(units, 2);
});

// SCRUM-46. The sales manager receives the product, then approves or rejects the refund.

const staffReturn = (manager, id, action, body) =>
  server()
    .post(`/api/staff/returns/${id}/${action}`)
    .set('Authorization', manager.authorization)
    .send(body);

async function waitForRefundEmail(refundId) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const row = await one('SELECT notified_at FROM public.refunds WHERE id = $1', [refundId]);
    if (row.notified_at) return row.notified_at;
    await delay(20);
  }
  assert.fail(`Refund ${refundId} was never emailed.`);
}

void test('a product bought at a discount is refunded at the price paid after the discount ended', async () => {
  const salesManager = await supportUser('sales_manager');
  const productManager = await insertStaff('product_manager', 'pm-refund@example.invalid');
  const buyer = await checkoutCustomer();
  const productId = await checkoutProduct('Refund racket', {
    price: '100.00',
    stock_quantity: 10,
  });
  const discount = (discountRate) =>
    server()
      .post('/api/staff/pricing/discount')
      .set('Authorization', salesManager.authorization)
      .send({ productIds: [String(productId)], discountRate })
      .expect(200);

  await discount(20);
  await cartAdd(buyer, productId, 2);
  const { order, deliveries } = await purchaseReviewItems(buyer, []);
  // $80.00 × 2 = $160.00, tax $12.80, free delivery.
  assert.equal(Number((await one('SELECT total_amount FROM public.orders WHERE id = $1', [order.orderId])).total_amount), 172.8);
  await discount(0);
  await deliverReviewItem(`Bearer ${await tokenFor(productManager)}`, deliveries[0].id);

  const { body: created } = await askReturn(buyer, order.orderId, [
    [deliveries[0].orderItemId, 1],
  ]).expect(201);
  // The current price is $100.00; the refund is the $80.00 paid plus its $6.40 of tax.
  assert.equal(created.refundAmount, 86.4);

  // Only the sales manager decides.
  await staffReturn(buyer, created.id, 'received').expect(403);
  await staffReturn(
    { authorization: `Bearer ${await tokenFor(productManager)}` },
    created.id,
    'received',
  ).expect(403);
  await staffReturn(salesManager, created.id, 'approve').expect(409);
  await staffReturn(salesManager, created.id, 'received').expect(200);
  const { body: approved } = await staffReturn(salesManager, created.id, 'approve').expect(200);
  assert.equal(approved.status, 'refunded');
  await staffReturn(salesManager, created.id, 'approve').expect(409);

  const refund = await one(
    'SELECT id, amount, payment_id, approved_by, status FROM public.refunds WHERE return_request_id = $1',
    [created.id],
  );
  assert.equal(Number(refund.amount), 86.4);
  assert.equal(refund.approved_by, salesManager.id);
  assert.equal(refund.status, 'succeeded');
  assert.ok(refund.payment_id);
  // One unit is back on the shelf; popularity still counts the sale.
  assert.deepEqual(await productStock(productId), { stock_quantity: 9, popularity: 2 });
  const item = await one(
    'SELECT stock_restored, stock_restored_at FROM public.return_items WHERE return_request_id = $1',
    [created.id],
  );
  assert.equal(item.stock_restored, true);
  assert.ok(item.stock_restored_at);
  // Half of the order is still kept, so the payment is not refunded as a whole.
  assert.equal(
    (await one('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId])).status,
    'succeeded',
  );

  const refundEmailedAt = await waitForRefundEmail(refund.id);
  const sent = orderEmails.filter(({ to }) => to === buyer.email);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].subject, `Your refund for return ${created.returnNumber} has been approved`);
  // My returns says the details were emailed: the refund's notified_at, read by the customer route.
  const { body: myRefunded } = await server()
    .get('/api/me/returns')
    .set('Authorization', buyer.authorization)
    .expect(200);
  assert.equal(myRefunded.find(({ id }) => id === created.id).emailSentAt, new Date(refundEmailedAt).toISOString());
  assert.ok(sent[0].text.includes('Total: $86.40'));
  assert.ok(sent[0].text.includes('Tax: $6.40'));
  assert.ok(sent[0].html.includes('$86.40'));
  assert.ok(sent[0].html.includes('$80.00'));

  const [entry] = await orderHistory(buyer);
  assert.equal(entry.status, 'delivered');
  assert.equal(entry.items[0].returnableQuantity, 1);
  assert.equal(entry.items[0].returns[0].status, 'refunded');
  assert.ok(entry.items[0].returns[0].refundedAt);
  assert.equal(entry.items[0].returns[0].priceTotal, 80);
  assert.equal(entry.items[0].returns[0].taxShare, 6.4);
  assert.equal(entry.items[0].returns[0].refundAmount, 86.4);

  const { body: listed } = await server()
    .get('/api/staff/returns?status=refunded')
    .set('Authorization', salesManager.authorization)
    .expect('Cache-Control', 'private, no-store')
    .expect(200);
  const row = listed.find(({ id }) => id === created.id);
  assert.equal(row.customer.email, buyer.email);
  assert.equal(row.daysSincePurchase, 0);
  assert.ok(row.emailSentAt);
});

void test('an approved return puts the pair back in the size that was bought', async () => {
  const salesManager = await supportUser('sales_manager');
  const productManager = await insertStaff('product_manager', `${randomUUID()}@example.invalid`);
  const buyer = await checkoutCustomer();
  const shoe = await checkoutProduct('Sized return shoe', { stock_quantity: 0 });
  const sizes = await addSizes(shoe, { 41: 4, 42: 1 });
  await cartAdd(buyer, shoe, 1, sizes[42]);
  const { order, deliveries } = await purchaseReviewItems(buyer, []);
  await deliverReviewItem(`Bearer ${await tokenFor(productManager)}`, deliveries[0].id);
  const { body: created } = await askReturn(buyer, order.orderId, [
    [deliveries[0].orderItemId, 1],
  ]).expect(201);
  await staffReturn(salesManager, created.id, 'received').expect(200);
  assert.deepEqual(await sizeStock(shoe), { total: 4, 41: 4, 42: 0 });

  await staffReturn(salesManager, created.id, 'approve').expect(200);
  assert.deepEqual(await sizeStock(shoe), { total: 5, 41: 4, 42: 1 });
  // The pair was still sold, so popularity stays.
  assert.deepEqual(await productStock(shoe), { stock_quantity: 5, popularity: 1 });
});

void test('one order with two sizes shows each size to the staff, in My returns, on the support desk and in the refund email', async () => {
  const salesManager = await supportUser('sales_manager');
  const productManager = await insertStaff('product_manager', `${randomUUID()}@example.invalid`);
  const pmAuth = `Bearer ${await tokenFor(productManager)}`;
  const buyer = await checkoutCustomer();
  const shoe = await checkoutProduct('Two sizes shoe', { stock_quantity: 0 });
  const sizes = await addSizes(shoe, { 41: 2, 42: 2 });
  const ball = await checkoutProduct('Two sizes ball', { stock_quantity: 5 });
  await cartAdd(buyer, shoe, 1, sizes[41]);
  await cartAdd(buyer, shoe, 1, sizes[42]);
  const { order, deliveries } = await purchaseReviewItems(buyer, [ball]);

  const { body: listed } = await server()
    .get('/api/staff/deliveries')
    .set('Authorization', pmAuth)
    .expect(200);
  const rows = listed.filter(({ orderNumber }) => orderNumber === order.orderNumber);
  const labels = (lines) => lines.map(({ productName, size }) => `${productName} ${size ?? '-'}`).sort();
  const expected = ['Two sizes ball -', 'Two sizes shoe 41', 'Two sizes shoe 42'];
  assert.deepEqual(labels(rows), expected);
  assert.ok(!('size' in rows.find(({ productName }) => productName === 'Two sizes ball')));

  for (const { id } of deliveries) await deliverReviewItem(pmAuth, id);
  const { body: created } = await askReturn(
    buyer,
    order.orderId,
    deliveries.map(({ orderItemId }) => [orderItemId, 1]),
  ).expect(201);
  assert.deepEqual(labels(created.items), expected);
  for (const [path, authorization] of [
    ['/api/me/returns', buyer.authorization],
    ['/api/staff/returns', salesManager.authorization],
  ]) {
    const { body } = await server().get(path).set('Authorization', authorization).expect(200);
    assert.deepEqual(labels(body.find(({ id }) => id === created.id).items), expected);
  }

  // The support desk shows the sizes of the latest orders and of the cart.
  await cartAdd(buyer, shoe, 1, sizes[41]);
  await cartAdd(buyer, shoe, 1, sizes[42]);
  const { body: account } = await support(
    'get',
    `staff/support/conversations/${await openRequest(buyer)}/customer`,
    await supportUser('support_agent'),
  );
  const named = (lines) => labels(lines.map(({ name, size }) => ({ productName: name, size })));
  assert.deepEqual(named(account.orders[0].items), expected);
  assert.deepEqual(named(account.cart.items), expected.slice(1));

  await staffReturn(salesManager, created.id, 'received').expect(200);
  await staffReturn(salesManager, created.id, 'approve').expect(200);
  const notice = await one(
    'SELECT id, body FROM public.notifications WHERE order_id = $1 AND title = $2',
    [order.orderId, `Refund approved for ${created.returnNumber}`],
  );
  await waitForOrderEmail(notice.id);
  const { text } = orderEmails.find(({ to }) => to === buyer.email);
  for (const size of [41, 42]) {
    assert.ok(notice.body.includes(`- Two sizes shoe (size ${size}): `));
    assert.ok(text.includes(`Two sizes shoe (size ${size}) × 1`));
  }
  assert.ok(text.includes('Two sizes ball × 1'));
});

void test('returning every unit over several requests with a rejection in between refunds exactly subtotal + tax', async () => {
  const salesManager = await supportUser('sales_manager');
  const productManager = await insertStaff('product_manager', 'pm-full-return@example.invalid');
  const pmAuth = `Bearer ${await tokenFor(productManager)}`;
  const buyer = await checkoutCustomer();
  const shirt = await checkoutProduct('Full return shirt', { price: '19.99', discount_rate: '15', stock_quantity: 10 });
  const socks = await checkoutProduct('Full return socks', { price: '7.49', stock_quantity: 10 });
  await cartAdd(buyer, shirt, 3);
  const { order, deliveries } = await purchaseReviewItems(buyer, [socks]);
  for (const delivery of deliveries) await deliverReviewItem(pmAuth, delivery.id);
  const lineOf = (productId) =>
    deliveries.find((delivery) => String(delivery.productId) === String(productId)).orderItemId;

  async function refundThrough(items) {
    const { body } = await askReturn(buyer, order.orderId, items).expect(201);
    await staffReturn(salesManager, body.id, 'received').expect(200);
    await staffReturn(salesManager, body.id, 'approve').expect(200);
  }

  await refundThrough([[lineOf(shirt), 1]]);
  const { body: rejected } = await askReturn(buyer, order.orderId, [[lineOf(shirt), 2]]).expect(201);
  await staffReturn(salesManager, rejected.id, 'received').expect(200);
  await staffReturn(salesManager, rejected.id, 'reject', { reason: 'Worn & washed <twice>.' }).expect(200);
  await staffReturn(salesManager, rejected.id, 'approve').expect(409);
  await refundThrough([
    [lineOf(shirt), 2],
    [lineOf(socks), 1],
  ]);

  const totals = await one(
    `SELECT (subtotal + tax_amount)::text AS refundable, total_amount - delivery_fee AS paid_without_delivery
     FROM public.orders WHERE id = $1`,
    [order.orderId],
  );
  const { refunded } = await one(
    'SELECT sum(amount)::text AS refunded FROM public.refunds WHERE order_id = $1',
    [order.orderId],
  );
  assert.equal(refunded, totals.refundable);
  assert.equal(Number(refunded), Number(totals.paid_without_delivery));
  assert.equal(
    (await one('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId])).status,
    'refunded',
  );
  assert.deepEqual(await productStock(shirt), { stock_quantity: 10, popularity: 3 });
  assert.deepEqual(await productStock(socks), { stock_quantity: 10, popularity: 1 });

  const [entry] = await orderHistory(buyer);
  const shirtLine = entry.items.find(({ productId }) => String(productId) === String(shirt));
  assert.equal(shirtLine.returnableQuantity, 0);
  assert.deepEqual(
    shirtLine.returns.map(({ status, rejectionReason }) => [status, rejectionReason]),
    [
      ['refunded', null],
      ['rejected', 'Worn & washed <twice>.'],
      ['refunded', null],
    ],
  );
  const notice = await one(
    "SELECT id, body FROM public.notifications WHERE order_id = $1 AND title = $2",
    [order.orderId, `Return ${rejected.returnNumber} rejected`],
  );
  assert.equal(notice.body, 'Worn & washed <twice>.');
  const rejectionEmailedAt = await waitForOrderEmail(notice.id);
  // My returns says the details were emailed: the rejection notification's emailed_at.
  const { body: myRejected } = await server()
    .get('/api/me/returns')
    .set('Authorization', buyer.authorization)
    .expect(200);
  assert.equal(
    myRejected.find(({ id }) => id === rejected.id).emailSentAt,
    new Date(rejectionEmailedAt).toISOString(),
  );
  const rejectionEmails = orderEmails.filter(
    ({ subject }) => subject === `Update on your return request ${rejected.returnNumber}`,
  );
  assert.equal(rejectionEmails.length, 1);
  // The reason is plain, escaped text in the HTML part.
  assert.ok(rejectionEmails[0].html.includes('Worn &amp; washed &lt;twice&gt;.'));
  assert.ok(!rejectionEmails[0].html.includes('<twice>'));
  assert.ok(rejectionEmails[0].text.includes('Worn & washed <twice>.'));
});

void test('a returned item of a partly delivered order is refunded only once the whole order is delivered', async () => {
  const salesManager = await supportUser('sales_manager');
  const productManager = await insertStaff('product_manager', 'pm-split-return@example.invalid');
  const pmAuth = `Bearer ${await tokenFor(productManager)}`;
  const buyer = await checkoutCustomer();
  const ball = await checkoutProduct('Split return ball', { stock_quantity: 10 });
  const bag = await checkoutProduct('Split return bag', { stock_quantity: 10 });
  // 1. Two items: the ball is delivered, the bag is still processing.
  const { order, deliveries } = await purchaseReviewItems(buyer, [ball, bag]);
  const deliveryOf = (productId) =>
    deliveries.find((delivery) => String(delivery.productId) === String(productId));
  await deliverReviewItem(pmAuth, deliveryOf(ball).id);
  const orderStatus = async () =>
    (await one('SELECT status FROM public.orders WHERE id = $1', [order.orderId])).status;
  assert.equal(await orderStatus(), 'processing');

  // 2. The customer may ask to return the delivered ball. 3. The store may receive it.
  const { body: asked } = await askReturn(buyer, order.orderId, [[deliveryOf(ball).orderItemId, 1]]).expect(201);
  const { body: received } = await staffReturn(salesManager, asked.id, 'received').expect(200);
  assert.equal(received.orderStatus, 'processing');

  // 4. Approving now is refused, and nothing changes.
  const snapshot = async () => ({
    request: (await one('SELECT status FROM public.return_requests WHERE id = $1', [asked.id])).status,
    stock: await productStock(ball),
    refunds: (await one('SELECT count(*)::int AS n FROM public.refunds WHERE order_id = $1', [order.orderId])).n,
    payment: (await one('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId])).status,
  });
  const before = await snapshot();
  assert.deepEqual(before, {
    request: 'received',
    stock: { stock_quantity: 9, popularity: 1 },
    refunds: 0,
    payment: 'succeeded',
  });
  const early = await staffReturn(salesManager, asked.id, 'approve').expect(409);
  assert.equal(
    early.body.message,
    `Order ${order.orderNumber} is not fully delivered yet. Approve this refund once the whole order is delivered.`,
  );
  assert.deepEqual(await snapshot(), before);

  // 5. The bag is delivered through the real deliveries route, which moves the order to delivered.
  await deliverReviewItem(pmAuth, deliveryOf(bag).id);
  assert.equal(await orderStatus(), 'delivered');

  // 6. Now the refund is approved, exactly once.
  const { body: approved } = await staffReturn(salesManager, asked.id, 'approve').expect(200);
  assert.equal(approved.status, 'refunded');
  assert.equal(approved.orderStatus, 'delivered');
  const again = await staffReturn(salesManager, asked.id, 'approve').expect(409);
  assert.equal(again.body.message, 'This refund was already approved.');
  assert.deepEqual(await snapshot(), {
    request: 'refunded',
    stock: { stock_quantity: 10, popularity: 1 },
    refunds: 1,
    payment: 'succeeded',
  });
});

for (const [breakage, breakPayment] of [
  ['failed', "UPDATE public.payments SET status = 'failed' WHERE order_id = $1"],
  ['missing', 'DELETE FROM public.payments WHERE order_id = $1'],
]) {
  void test(`a delivered order whose payment is ${breakage} is never returned or refunded, but can be rejected`, async () => {
    const salesManager = await supportUser('sales_manager');
    const { buyer, productId, order, orderItemId } = await deliveredPurchase(
      `Unpaid return ${breakage}`,
      3,
    );
    // Two requests made while the payment was still fine; the second one is received.
    const { body: requested } = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(201);
    const { body: received } = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(201);
    await staffReturn(salesManager, received.id, 'received').expect(200);
    await sql(breakPayment, [order.orderId]);

    const snapshot = async () => ({
      requests: (
        await sql('SELECT id::text, status FROM public.return_requests WHERE order_id = $1 ORDER BY id', [
          order.orderId,
        ])
      ).rows,
      stock: await productStock(productId),
      refunds: (await one('SELECT count(*)::int AS n FROM public.refunds WHERE order_id = $1', [order.orderId])).n,
      payments: (await sql('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId])).rows,
    });
    const before = await snapshot();
    assert.deepEqual(before.payments, breakage === 'failed' ? [{ status: 'failed' }] : []);

    // A new request: 409, and nothing is created.
    const asked = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(409);
    assert.equal(asked.body.message, 'This order has no successful payment, so it cannot be returned for a refund.');
    // Receiving and approving: 409, and nothing changes.
    const noPayment = 'This order has no successful payment, so it cannot be refunded.';
    const receive = await staffReturn(salesManager, requested.id, 'received').expect(409);
    assert.equal(receive.body.message, noPayment);
    const approve = await staffReturn(salesManager, received.id, 'approve').expect(409);
    assert.equal(approve.body.message, noPayment);
    assert.deepEqual(await snapshot(), before);

    // Reject stays possible: it never restocks or refunds, and it closes the request.
    await staffReturn(salesManager, requested.id, 'reject', { reason: 'No payment was taken.' }).expect(200);
    await staffReturn(salesManager, received.id, 'reject', { reason: 'No payment was taken.' }).expect(200);
    const after = await snapshot();
    assert.deepEqual(
      after.requests.map(({ status }) => status),
      ['rejected', 'rejected'],
    );
    assert.equal(after.refunds, 0);
    assert.deepEqual(after.stock, before.stock);
  });
}

for (const [mismatch, changePayment, correctPayment, reason] of [
  [
    'smaller than the refund',
    'UPDATE public.payments SET amount = 5 WHERE order_id = $1',
    `UPDATE public.payments SET amount =
       (SELECT total_amount FROM public.orders WHERE id = $1) WHERE order_id = $1`,
    'This refund would give back more than was paid for this order, so it cannot be approved. Check its payment first.',
  ],
  [
    'taken twice',
    // transaction_ref is unique, so the second payment leaves it empty.
    `INSERT INTO public.payments
       (order_id, status, amount, currency, card_brand, card_last4, transaction_ref, processed_at)
     SELECT order_id, status, amount, currency, card_brand, card_last4, NULL, processed_at
     FROM public.payments WHERE order_id = $1`,
    'DELETE FROM public.payments WHERE order_id = $1 AND transaction_ref IS NULL',
    'This order has more than one successful payment, so it cannot be refunded here. Check its payments first.',
  ],
]) {
  void test(`a received return whose payment was ${mismatch} is not refunded until the payment is corrected`, async () => {
    const salesManager = await supportUser('sales_manager');
    const { buyer, productId, order, orderItemId } = await deliveredPurchase(
      `Mismatched refund ${mismatch}`,
      1,
    );
    const { body: asked } = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(201);
    await staffReturn(salesManager, asked.id, 'received').expect(200);
    await sql(changePayment, [order.orderId]);

    const snapshot = async () => ({
      request: await one(
        'SELECT status, resolved_by, resolved_at FROM public.return_requests WHERE id = $1',
        [asked.id],
      ),
      stock: await productStock(productId),
      refunds: (await one('SELECT count(*)::int AS n FROM public.refunds WHERE order_id = $1', [order.orderId])).n,
      payments: (
        await sql('SELECT status, amount FROM public.payments WHERE order_id = $1 ORDER BY id', [order.orderId])
      ).rows,
      notifications: (
        await one('SELECT count(*)::int AS n FROM public.notifications WHERE order_id = $1', [order.orderId])
      ).n,
    });
    const before = await snapshot();
    assert.equal(before.request.status, 'received');
    assert.equal(before.refunds, 0);

    const refused = await staffReturn(salesManager, asked.id, 'approve').expect(409);
    assert.equal(refused.body.message, reason);
    assert.deepEqual(await snapshot(), before);

    // Once the payment is corrected the same return is refunded, once.
    await sql(correctPayment, [order.orderId]);
    await staffReturn(salesManager, asked.id, 'approve').expect(200);
    const after = await snapshot();
    assert.equal(after.request.status, 'refunded');
    assert.equal(after.refunds, 1);
    assert.equal(after.stock.stock_quantity, before.stock.stock_quantity + 1);
    assert.deepEqual(after.payments.map(({ status }) => status), ['refunded']);
  });
}

void test('two returns of one order approved at the same moment never refund more than the payment took', async () => {
  const salesManager = await supportUser('sales_manager');
  for (const round of [1, 2, 3]) {
    const { buyer, productId, order, orderItemId } = await deliveredPurchase(`Refund limit race ${round}`, 2);
    const returnIds = [];
    for (const quantity of [1, 1]) {
      const { body } = await askReturn(buyer, order.orderId, [[orderItemId, quantity]]).expect(201);
      await staffReturn(salesManager, body.id, 'received').expect(200);
      returnIds.push(body.id);
    }
    // Each refund is $21.60, so $30.00 covers one of them, not both.
    await sql('UPDATE public.payments SET amount = 30 WHERE order_id = $1', [order.orderId]);

    // `then` sends each request now, so both meet at the order lock.
    const responses = await whileRowIsLocked('orders', order.orderId, () =>
      returnIds.map((id) => staffReturn(salesManager, id, 'approve').then((response) => response)),
    );
    assert.deepEqual(statuses(responses), [200, 409]);

    const refunds = await sql('SELECT amount::text FROM public.refunds WHERE order_id = $1', [order.orderId]);
    assert.deepEqual(refunds.rows, [{ amount: '21.60' }]);
    const requests = await sql(
      'SELECT status::text FROM public.return_requests WHERE order_id = $1 ORDER BY status::text',
      [order.orderId],
    );
    assert.deepEqual(requests.rows, [{ status: 'received' }, { status: 'refunded' }]);
    assert.equal((await productStock(productId)).stock_quantity, 9);
    assert.equal(
      (await one('SELECT status FROM public.payments WHERE order_id = $1', [order.orderId])).status,
      'succeeded',
    );
  }
});

void test('two managers approve and reject the same received return at the same moment: one wins, the other gets 409, never 500', async () => {
  const approver = await supportUser('sales_manager');
  const rejecter = await supportUser('sales_manager');
  for (const round of [1, 2, 3, 4, 5]) {
    const { buyer, productId, order, orderItemId } = await deliveredPurchase(
      `Approve reject race ${round}`,
      1,
    );
    const { body: created } = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(201);
    await staffReturn(approver, created.id, 'received').expect(200);
    assert.deepEqual(await productStock(productId), { stock_quantity: 9, popularity: 1 });

    // `then` sends each request now, so both meet at the order lock.
    const [approved, rejected] = await whileRowIsLocked('orders', order.orderId, () => [
      staffReturn(approver, created.id, 'approve').then((response) => response),
      staffReturn(rejecter, created.id, 'reject', { reason: 'Item was damaged' }).then(
        (response) => response,
      ),
    ]);
    assert.deepEqual(
      statuses([approved, rejected]),
      [200, 409],
      `round ${round}: approve ${approved.status}, reject ${rejected.status}`,
    );

    const request = await one('SELECT status FROM public.return_requests WHERE id = $1', [
      created.id,
    ]);
    const { refunds } = await one(
      'SELECT count(*)::int AS refunds FROM public.refunds WHERE return_request_id = $1',
      [created.id],
    );
    const stock = await productStock(productId);
    if (approved.status === 200) {
      assert.match(rejected.body.message, /already refunded/);
      assert.deepEqual([request.status, refunds, stock.stock_quantity], ['refunded', 1, 10]);
    } else {
      assert.match(approved.body.message, /rejected/);
      assert.deepEqual([request.status, refunds, stock.stock_quantity], ['rejected', 0, 9]);
    }
  }
});

void test('approving a return and the first review of the same product at the same moment both succeed', async () => {
  const salesManager = await supportUser('sales_manager');
  for (const round of [1, 2, 3, 4, 5]) {
    const { buyer, productId, order, orderItemId } = await deliveredPurchase(
      `Approve review race ${round}`,
      2,
    );
    const { body: created } = await askReturn(buyer, order.orderId, [[orderItemId, 1]]).expect(201);
    await staffReturn(salesManager, created.id, 'received').expect(200);

    // `then` sends each request now, so both are in flight together.
    const [approved, reviewed] = await whileRowIsLocked('orders', order.orderId, () => [
      staffReturn(salesManager, created.id, 'approve').then((response) => response),
      submitReview(buyer, String(orderItemId), 5).then((response) => response),
    ]);
    assert.deepEqual(
      [approved.status, reviewed.status],
      [200, 201],
      `round ${round}: approve ${approved.status}, review ${reviewed.status}`,
    );
    assert.deepEqual(await productStock(productId), { stock_quantity: 9, popularity: 2 });
    const { reviews } = await one(
      'SELECT count(*)::int AS reviews FROM public.reviews WHERE product_id = $1 AND user_id = $2',
      [productId, buyer.id],
    );
    assert.equal(reviews, 1);
  }
});
