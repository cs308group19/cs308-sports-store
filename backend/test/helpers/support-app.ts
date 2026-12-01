import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { JWKS } from '../../src/auth/jwks.js';
import { MAIL_TRANSPORT } from '../../src/mail/mail.transport.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SupabaseAdminService } from '../../src/supabase/supabase-admin.service.js';
import { SupportClock } from '../../src/support/support.clock.js';
import {
  LocalFileStore,
  SupportFileStore,
} from '../../src/support/support.file-store.js';
import { SUPPORT_HEARTBEAT_MS } from '../../src/support/support.stream.service.js';
import { createTestJwt } from './jwt.js';
import { createSupportDb } from './support-db.js';

/** Tuesday 1 December 2026, 12:00 in Istanbul: the support team is open. */
export const OPEN_TIME = '2026-12-01T09:00:00.000Z';
export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

export interface StreamEvent {
  type: string;
  data: any;
}

/** An open Server-Sent Events connection. */
export interface Stream {
  status: number;
  contentType: string;
  events: StreamEvent[];
  comments: string[];
  /** The whole response so far: the JSON body when the stream was refused. */
  text: () => string;
  /** The first event of this type that matches, waiting for it if needed. */
  next: (type: string, match?: (data: any) => boolean) => Promise<any>;
  until: (done: () => boolean) => Promise<void>;
  ended: Promise<void>;
  close: () => void;
}

type Who = { user?: string; token?: string };

/**
 * The whole app with a fake database, a test clock and a fast heartbeat, for the support e2e
 * tests: real guards, pipes, routing and streams.
 */
export async function createSupportApp(heartbeatMs = 40) {
  const db = createSupportDb();
  db.addProfile('customer-a', 'customer', 'Jamie Rivera');
  db.addProfile('customer-b', 'customer', 'Blair Stone');
  db.addProfile('agent-sam', 'support_agent', 'Sam Support');
  db.addProfile('agent-kim', 'support_agent', 'Kim Helper');
  db.addProfile('product', 'product_manager', 'Pat Product');
  db.addProfile('sales', 'sales_manager', 'Sal Sales');

  let now = new Date(OPEN_TIME);
  const clock = {
    now: () => now,
    set: (iso: string) => {
      now = new Date(iso);
    },
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };

  /** Every email handed to the mail server. `mail.fail` makes the next ones fail. */
  const mail = {
    sent: [] as { to: string; subject: string; text: string; from: string }[],
    fail: false,
  };
  const transport = {
    sendMail: async (message: (typeof mail.sent)[number]) => {
      if (mail.fail) {
        throw Object.assign(new Error(`550 ${message.to} rejected`), {
          code: 'EENVELOPE',
        });
      }
      mail.sent.push(message);
      return {};
    },
  };
  /** What Supabase Auth knows about each account's email address. */
  const confirmed = new Map<string, string | null>();
  const admin = {
    auth: {
      getUserById: async (id: string) => {
        const profile = db.data.profiles.find((row) => row.id === id);
        const confirmedAt = confirmed.has(id)
          ? confirmed.get(id)
          : '2026-11-01T00:00:00.000Z';
        return {
          data: {
            user: profile && {
              id,
              email: profile.email,
              email_confirmed_at: confirmedAt,
            },
          },
          error: null,
        };
      },
    },
  };

  // Attached files go to a folder of this test's own, removed afterwards.
  const uploads = mkdtempSync(join(tmpdir(), 'rally-support-test-'));
  const store = new LocalFileStore(uploads);

  const jwt = await createTestJwt();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JWKS)
    .useValue(jwt.jwks)
    .overrideProvider(PrismaService)
    .useValue(db.client)
    .overrideProvider(SupabaseAdminService)
    .useValue(admin)
    .overrideProvider(MAIL_TRANSPORT)
    .useValue(transport)
    .overrideProvider(SupportClock)
    .useValue(clock)
    .overrideProvider(SupportFileStore)
    .useValue(store)
    .overrideProvider(SUPPORT_HEARTBEAT_MS)
    .useValue(heartbeatMs)
    .compile();
  const app: INestApplication = moduleRef.createNestApplication();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const streams: Stream[] = [];

  /** A request as a signed-in user, with support tokens, both or neither. */
  async function call(
    method: 'get' | 'post',
    path: string,
    who: Who = {},
    body?: object,
  ) {
    const req = request(app.getHttpServer())[method](`/api/${path}`);
    if (who.user) {
      req.set('Authorization', `Bearer ${await jwt.sign({ sub: who.user })}`);
    }
    if (who.token) req.set('X-Support-Token', who.token);
    return body === undefined ? req : req.send(body);
  }

  function openStream(path: string): Promise<Stream> {
    return new Promise((resolve, reject) => {
      const url = `http://127.0.0.1:${port}/api/${path}`;
      // No pooled connection: one left idle would hold up app.close() for seconds.
      const req = get(url, { agent: false }, (res) => {
        const stream = read(res, () => req.destroy());
        streams.push(stream);
        resolve(stream);
      });
      req.on('error', reject);
    });
  }

  return {
    app,
    db,
    clock,
    mail,
    confirmed,
    store,
    /** The names of the files on disk. */
    storedFiles: () => readdirSync(uploads),
    uploadsFolder: uploads,
    jwt,
    call,
    openStream,
    /** A new guest request. */
    async guestRequest(message = 'My racket arrived broken', extra = {}) {
      const res = await call(
        'post',
        'support/conversations',
        {},
        {
          message,
          name: 'Gus Guest',
          email: 'gus@example.com',
          ...extra,
        },
      );
      expect(res.status).toBe(201);
      return {
        id: res.body.conversation.id as number,
        token: res.body.guestToken as string,
      };
    },
    async customerRequest(user = 'customer-a', message = 'Where is my order?') {
      const res = await call(
        'post',
        'support/conversations',
        { user },
        { message },
      );
      expect(res.status).toBe(201);
      return res.body.conversation.id as number;
    },
    claim: (id: number, user = 'agent-sam') =>
      call('post', `staff/support/conversations/${id}/claim`, { user }),
    resolve: (id: number, user = 'agent-sam') =>
      call('post', `staff/support/conversations/${id}/resolve`, { user }),
    async ticket(who: Who, conversationId?: number) {
      const res = await call(
        'post',
        'support/stream-ticket',
        who,
        conversationId === undefined ? {} : { conversationId },
      );
      expect(res.status).toBe(200);
      return res.body.ticket as string;
    },
    async close() {
      for (const stream of streams) stream.close();
      await app.close();
      rmSync(uploads, { recursive: true, force: true });
    },
  };
}

function read(res: IncomingMessage, close: () => void): Stream {
  const events: StreamEvent[] = [];
  const comments: string[] = [];
  const waiting = new Set<() => void>();
  let text = '';
  let pending = '';
  res.setEncoding('utf8');
  res.on('data', (chunk: string) => {
    text += chunk;
    pending += chunk;
    const blocks = pending.split('\n\n');
    pending = blocks.pop()!;
    for (const block of blocks) {
      let type = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(': ')) comments.push(line.slice(2));
        if (line.startsWith('event: ')) type = line.slice(7);
        if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (data.length > 0) {
        events.push({ type, data: JSON.parse(data.join('\n')) });
      }
    }
    for (const check of waiting) check();
  });
  res.on('error', () => undefined);
  const ended = new Promise<void>((resolve) => res.on('close', resolve));

  const until = (done: () => boolean) =>
    new Promise<void>((resolve, reject) => {
      const check = () => {
        if (!done()) return;
        clearTimeout(timer);
        waiting.delete(check);
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.delete(check);
        reject(new Error(`Nothing arrived. The stream so far:\n${text}`));
      }, 2000);
      waiting.add(check);
      check();
    });

  return {
    status: res.statusCode!,
    contentType: res.headers['content-type'] ?? '',
    events,
    comments,
    text: () => text,
    until,
    async next(type, match = () => true) {
      const find = () =>
        events.find((event) => event.type === type && match(event.data));
      await until(() => find() !== undefined);
      return find()!.data;
    },
    ended,
    close,
  };
}
