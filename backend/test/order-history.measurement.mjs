// Measure the real order history route against a PostgreSQL instance owned by this process.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Client } from 'pg';

const warmups = 5;
const repetitions = 20;
const counts = [1, 50, 200];
const supabaseUrl = 'http://127.0.0.1:1';
const databaseName = 'rally_test_order_history_measurement';
const migrationDir = new URL('../../supabase/migrations/', import.meta.url);
const snapshot = fileURLToPath(new URL('../../', import.meta.url));

async function freeLoopbackPort() {
  const server = createServer();
  await new Promise((listen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', listen);
  });
  const { port } = server.address();
  await new Promise((close, reject) => server.close((error) => error ? reject(error) : close()));
  return port;
}

async function migrate(db) {
  assert.equal((await db.query(
    "SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')",
  )).rowCount, 0);
  await db.query(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE supabase_auth_admin NOLOGIN;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    GRANT USAGE ON SCHEMA public TO anon, authenticated, supabase_auth_admin;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
  `);
  for (const file of (await readdir(migrationDir)).filter((name) => name.endsWith('.sql')).sort()) {
    await db.query(await readFile(new URL(file, migrationDir), 'utf8'));
  }
}

async function seed(db) {
  const { rows: [{ id: productId }] } = await db.query(`
    WITH category AS (
      INSERT INTO public.categories (name, slug) VALUES ('Measurement', 'measurement') RETURNING id
    )
    INSERT INTO public.products
      (sku, name, model, serial_number, description, category_id, stock_quantity, price, distributor)
    SELECT 'MEASURE', 'Measurement product', 'M-1', 'MEAS-1', 'Measurement fixture', id, 100, 50, 'Test fixture'
      FROM category
    RETURNING id
  `);
  const scenarios = [];
  for (const count of counts) {
    const userId = randomUUID();
    const prefix = `MEAS-${String(count).padStart(3, '0')}-`;
    await db.query('INSERT INTO auth.users (id) VALUES ($1)', [userId]);
    await db.query(`
      INSERT INTO public.profiles (id, email, full_name, role)
      VALUES ($1, $2, 'Measurement customer', 'customer')
    `, [userId, `measurement-${count}@example.invalid`]);
    await db.query(`
      WITH inserted_orders AS (
        INSERT INTO public.orders (
          order_number, user_id, status, subtotal, total_amount, delivery_recipient, delivery_address, created_at
        )
        SELECT $1 || lpad(n::text, 3, '0'), $2,
          (CASE WHEN n = $3 THEN 'processing' ELSE 'delivered' END)::public.order_status,
          50, 50, 'Measurement customer', 'Measurement address',
          TIMESTAMPTZ '2026-01-01T00:00:00Z' + n * INTERVAL '1 hour'
        FROM generate_series(1, $3::integer) AS fixture(n)
        RETURNING id, order_number, status, user_id
      ), inserted_items AS (
        INSERT INTO public.order_items (
          order_id, product_id, product_name, product_model, quantity, unit_list_price, unit_price_paid, line_total
        )
        SELECT id, $4, 'Measurement product', 'M-1', 1, 50, 50, 50 FROM inserted_orders
        RETURNING id, order_id, product_id
      ), inserted_invoices AS (
        INSERT INTO public.invoices (
          invoice_number, order_id, user_id, billed_to_name, billed_to_address, subtotal, total_amount
        )
        SELECT order_number || '-I', id, user_id, 'Measurement customer', 'Measurement address', 50, 50
        FROM inserted_orders
      )
      INSERT INTO public.deliveries (
        delivery_number, order_id, order_item_id, customer_id, product_id, quantity,
        total_price, delivery_address, status, is_completed
      )
      SELECT o.order_number || '-D', o.id, i.id, o.user_id, i.product_id, 1, 50, 'Measurement address',
        o.status, o.status = 'delivered'
      FROM inserted_orders o JOIN inserted_items i ON i.order_id = o.id
    `, [prefix, userId, count, productId]);
    scenarios.push({ count, prefix, userId, samples: [] });
  }
  await db.query('ANALYZE');
  return scenarios;
}

function getOrderHistory(agent, port, token) {
  const started = performance.now();
  return new Promise((done, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      method: 'GET',
      path: '/api/me/orders',
      agent,
      headers: { Authorization: `Bearer ${token}`, 'Accept-Encoding': 'identity' },
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        const milliseconds = performance.now() - started;
        done({ status: response.statusCode, milliseconds, body: Buffer.concat(chunks) });
      });
    });
    req.setTimeout(10_000, () => req.destroy(new Error('Order history request timed out.')));
    req.on('error', reject);
    req.end();
  });
}

async function measure(app, agent, scenarios, key) {
  const port = app.getHttpServer().address().port;
  for (const scenario of scenarios) {
    scenario.token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'measure-local' })
      .setSubject(scenario.userId)
      .setIssuer(`${supabaseUrl}/auth/v1`)
      .setAudience('authenticated')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key);
  }
  for (let round = 0; round < warmups + repetitions; round++) {
    // Rotate which scenario runs first without changing concurrency or request spacing.
    for (let i = 0; i < scenarios.length; i++) {
      const current = scenarios[(round + i) % scenarios.length];
      const response = await getOrderHistory(agent, port, current.token);
      assert.equal(response.status, 200, response.body.toString());
      const orders = JSON.parse(response.body.toString());
      assert.equal(orders.length, current.count);
      assert.equal(orders[0].status, 'processing');
      assert(orders.every((order) => order.orderNumber.startsWith(current.prefix) &&
        order.items.length === 1 && order.invoiceId !== null));
      assert(orders.slice(1).every((order) => order.status === 'delivered' && order.items[0].delivered));
      if (round >= warmups) {
        current.samples.push({ bytes: response.body.length, milliseconds: response.milliseconds });
      }
    }
  }
}

function summarize({ count, samples }) {
  const times = samples.map((sample) => sample.milliseconds).sort((a, b) => a - b);
  const sizes = samples.map((sample) => sample.bytes);
  assert(sizes.every((size) => size === sizes[0]));
  return {
    orders: count,
    measuredRequests: samples.length,
    warmupRequests: warmups,
    responseBytes: sizes[0],
    medianMs: Number(((times[times.length / 2 - 1] + times[times.length / 2]) / 2).toFixed(2)),
    p95Ms: Number(times[Math.ceil(times.length * 0.95) - 1].toFixed(2)),
  };
}

const toolPath = process.env.RALLY_EMBEDDED_POSTGRES_MODULE;
assert(toolPath, 'Set RALLY_EMBEDDED_POSTGRES_MODULE to embedded-postgres/dist/index.js.');
const { default: EmbeddedPostgres } = await import(pathToFileURL(resolve(toolPath)));
const folder = await mkdtemp(join(snapshot, '.order-history-measurement-'));
const dbPort = await freeLoopbackPort();
const password = randomBytes(20).toString('hex');
const databaseUrl = `postgresql://postgres:${password}@127.0.0.1:${dbPort}/${databaseName}`;
const cluster = new EmbeddedPostgres({
  databaseDir: join(folder, 'pgdata'),
  user: 'postgres',
  password,
  port: dbPort,
  persistent: false,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'timezone=UTC', '-c', 'unix_socket_directories='],
  onLog: () => {},
});
const db = new Client({ connectionString: databaseUrl });
const agent = new Agent({ keepAlive: true, maxSockets: 1 });
let dbStarted = false;
let app;
try {
  await cluster.initialise();
  await cluster.start();
  dbStarted = true;
  await cluster.createDatabase(databaseName);
  await db.connect();
  await migrate(db);
  const scenarios = await seed(db);
  Object.assign(process.env, {
    NODE_ENV: 'test',
    STORAGE_DRIVER: 'local',
    CATALOGUE_UPLOAD_DIR: join(folder, 'catalogue'),
    SUPPORT_UPLOAD_DIR: join(folder, 'support'),
    DATABASE_URL: databaseUrl,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SECRET_KEY: 'sb_secret_measurement',
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SUPPORT_LINK_SECRET: randomBytes(32).toString('base64'),
    CORS_ORIGIN: 'http://127.0.0.1:1',
  });
  const [
    { Test }, { AppModule }, { configureApp }, { JWKS }, { SupabaseAdminService }, { MAIL_TRANSPORT },
  ] = await Promise.all([
    import('@nestjs/testing'), import('../dist/app.module.js'), import('../dist/app.setup.js'),
    import('../dist/auth/jwks.js'), import('../dist/supabase/supabase-admin.service.js'),
    import('../dist/mail/mail.transport.js'),
  ]);
  const keys = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'measure-local', alg: 'ES256' };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JWKS).useValue(createLocalJWKSet({ keys: [jwk] }))
    .overrideProvider(SupabaseAdminService).useValue({})
    .overrideProvider(MAIL_TRANSPORT).useValue({})
    .compile();
  app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  await measure(app, agent, scenarios, keys.privateKey);
  console.log(JSON.stringify({
    route: 'GET /api/me/orders',
    baselineRevision: '582991ed343f8e5510c77239e8776c945ace6ded',
    node: process.version,
    postgres: (await db.query('SHOW server_version')).rows[0].server_version,
    totalRequests: counts.length * (warmups + repetitions),
    results: scenarios.map(summarize),
  }, null, 2));
} finally {
  agent.destroy();
  try {
    try {
      await app?.close();
    } finally {
      await db.end();
    }
  } finally {
    try {
      if (dbStarted) await cluster.stop();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
