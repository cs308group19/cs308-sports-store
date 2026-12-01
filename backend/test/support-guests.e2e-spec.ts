import { GuestLinks } from '../src/support/support.link.js';
import { generateGuestToken } from '../src/support/support.token.js';
import { createSupportApp, DAY, MINUTE } from './helpers/support-app.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change them.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
    APP_URL: 'https://shop.rally.test',
    MAIL_FROM: 'RALLY Sports <no-reply@rally.store>',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;

/**
 * SCRUM-116. Guest emails, the private link and linking on sign-in, through the real guards,
 * pipes and routing, with an in-memory database and mail server.
 */
describe('Support for guests: emails, private link and linking (e2e)', () => {
  let t: App;
  const sam = { user: 'agent-sam' };
  const jamie = { user: 'customer-a' };
  /** The address of customer-a's account. */
  const JAMIE = 'customer-a@example.com';

  beforeEach(async () => {
    t = await createSupportApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const reply = (id: number, who: object = sam, message = 'On it.') =>
    t.call('post', `staff/support/conversations/${id}/messages`, who, {
      message,
    });
  const view = (id: number, who: object) =>
    t.call('get', `support/conversations/${id}`, who);
  const signature = (id: number) => t.app.get(GuestLinks).sign(BigInt(id));
  const open = (id: number, token = signature(id), who: object = {}) =>
    t.call('post', `support/conversations/${id}/link`, who, { token });
  const linkAccount = (who: object) => t.call('post', 'me/support/link', who);
  const subjects = () => t.mail.sent.map((message) => message.subject);
  /** The failure of an unawaited send is handled after the response. */
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  /** A guest request made with this address. */
  const guestRequest = (email = 'gus@example.com', message = 'Help') =>
    t.guestRequest(message, { email });

  describe('"We got your request"', () => {
    it('goes to the guest with the private link', async () => {
      const { id, token } = await guestRequest();

      expect(t.mail.sent).toHaveLength(1);
      const [mail] = t.mail.sent;
      expect(mail).toMatchObject({
        to: 'gus@example.com',
        from: 'RALLY Sports <no-reply@rally.store>',
        subject: `We got your request #${id}`,
      });
      expect(mail.text).toContain(
        `https://shop.rally.test/support/requests/${id}?t=${signature(id)}`,
      );
      expect(mail.text).not.toContain(token);
    });

    it('repeats nothing the visitor wrote', async () => {
      await t.guestRequest('Visit evil.example now', {
        name: 'Click http://evil.example',
      });

      expect(t.mail.sent[0].text).not.toContain('evil');
    });

    it('is sent once, not for the open request returned again', async () => {
      const first = await guestRequest();

      await t.call(
        'post',
        'support/conversations',
        { token: first.token },
        { message: 'again', name: 'Gus', email: 'gus@example.com' },
      );

      expect(t.mail.sent).toHaveLength(1);
    });

    it('is not sent to signed-in customers', async () => {
      await t.customerRequest();

      expect(t.mail.sent).toEqual([]);
    });

    it('failing does not fail the request', async () => {
      t.mail.fail = true;

      const { id, token } = await guestRequest();

      expect((await view(id, { token })).status).toBe(200);
    });
  });

  describe('"An agent replied"', () => {
    let id: number;

    beforeEach(async () => {
      ({ id } = await guestRequest());
      await t.claim(id);
      t.mail.sent.length = 0;
    });

    it('names the agent by first name and has the link, not the reply', async () => {
      await reply(id, sam, 'secret-answer');

      expect(t.mail.sent).toHaveLength(1);
      expect(t.mail.sent[0]).toMatchObject({
        to: 'gus@example.com',
        subject: `An agent replied to request #${id}`,
      });
      expect(t.mail.sent[0].text).toContain('Sam replied');
      expect(t.mail.sent[0].text).not.toContain('Sam Support');
      expect(t.mail.sent[0].text).not.toContain('secret-answer');
      expect(t.mail.sent[0].text).toContain(signature(id));
    });

    it('is not sent twice within 15 minutes', async () => {
      await reply(id);
      t.clock.advance(MINUTE);
      await reply(id);
      t.clock.advance(14 * MINUTE - 1);
      await reply(id);

      expect(subjects()).toHaveLength(1);

      t.clock.advance(1);
      await reply(id);
      expect(subjects()).toHaveLength(2);
    });

    it('is counted for each request on its own', async () => {
      const other = await guestRequest('dana@example.com');
      await t.claim(other.id);
      t.mail.sent.length = 0;

      await reply(id);
      await reply(other.id);

      expect(t.mail.sent.map((message) => message.to)).toEqual([
        'gus@example.com',
        'dana@example.com',
      ]);
    });

    it('goes once for two replies sent at the same moment', async () => {
      await Promise.all([reply(id), reply(id)]);

      expect(subjects()).toHaveLength(1);
    });

    it('may be sent again at once when the mail server failed', async () => {
      t.mail.fail = true;
      expect((await reply(id)).status).toBe(201);
      await settle();
      t.mail.fail = false;

      await reply(id);

      expect(subjects()).toHaveLength(1);
    });

    it('is not sent for a refused reply', async () => {
      await reply(id, { user: 'agent-kim' });

      expect(t.mail.sent).toEqual([]);
    });

    it('is not sent when the visitor writes', async () => {
      const guest = await guestRequest('own@example.com');
      t.mail.sent.length = 0;

      await t.call(
        'post',
        `support/conversations/${guest.id}/messages`,
        { token: guest.token },
        { message: 'more' },
      );

      expect(t.mail.sent).toEqual([]);
    });

    it('is never sent for a customer request', async () => {
      const mine = await t.customerRequest();
      await t.claim(mine);

      await reply(mine);

      expect(t.mail.sent).toEqual([]);
    });
  });

  describe('POST /api/support/conversations/:id/link', () => {
    let id: number;
    let creator: string;

    beforeEach(async () => {
      ({ id, token: creator } = await guestRequest());
    });

    it('gives another browser its own token for that request', async () => {
      const res = await open(id);

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      const token = res.body.guestToken as string;
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(token).not.toBe(creator);
      // Stored hashed, like any guest token.
      expect(JSON.stringify(t.db.tokensOf(id), bigints)).not.toContain(token);
      expect(t.db.tokensOf(id)).toHaveLength(1);
      // The browser that created the request keeps working.
      expect((await view(id, { token })).status).toBe(200);
      expect((await view(id, { token: creator })).status).toBe(200);
    });

    it('lets the new token do everything the first one can', async () => {
      const token = (await open(id)).body.guestToken as string;
      const who = { token };

      const list = await t.call('get', 'support/conversations', who);
      expect(list.body.conversations.map((row: any) => row.id)).toEqual([id]);
      const sent = await t.call(
        'post',
        `support/conversations/${id}/messages`,
        who,
        { message: 'from my phone' },
      );
      expect(sent.status).toBe(201);
      const stream = await t.openStream(
        `support/conversations/${id}/stream?ticket=${await t.ticket(who, id)}`,
      );
      await stream.next('status');
      const again = await t.call('post', 'support/conversations', who, {
        message: 'x',
        name: 'Gus',
        email: 'gus@example.com',
      });
      expect(again.status).toBe(200);
      expect(
        (await t.call('post', `support/conversations/${id}/close`, who)).status,
      ).toBe(200);
    });

    it('opens that request only', async () => {
      const other = await guestRequest('dana@example.com');

      const token = (await open(id)).body.guestToken as string;

      expect((await view(other.id, { token })).status).toBe(404);
      expect((await open(other.id, signature(id))).status).toBe(404);
    });

    it('gives no second token to a browser that can already open it', async () => {
      const mine = await open(id, signature(id), { token: creator });
      expect(mine.body).toEqual({ guestToken: null });

      const token = (await open(id)).body.guestToken as string;
      expect((await open(id, signature(id), { token })).body).toEqual({
        guestToken: null,
      });
      expect(t.db.tokensOf(id)).toHaveLength(1);
    });

    it.each([
      ['a wrong signature', () => 'a'.repeat(43)],
      ["another request's signature", () => signature(id + 1)],
      ['the guest token', () => creator],
      ['a shortened signature', () => signature(id).slice(1)],
    ])('refuses %s as if the request did not exist', async (_name, token) => {
      const res = await open(id, token());

      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Support request not found.');
      expect(t.db.tokensOf(id)).toEqual([]);
    });

    it('answers the same for a request that does not exist', async () => {
      expect((await open(999)).status).toBe(404);
    });

    it.each([{}, { token: '' }, { token: 'a'.repeat(101) }, { token: 5 }])(
      'refuses the body %j',
      async (body) => {
        const res = await t.call(
          'post',
          `support/conversations/${id}/link`,
          {},
          body,
        );
        expect(res.status).toBe(400);
      },
    );

    it('has no link for a request a customer made', async () => {
      const mine = await t.customerRequest();

      expect((await open(mine)).status).toBe(404);
    });

    it('works until 30 days after the request is closed', async () => {
      await t.call('post', `support/conversations/${id}/close`, {
        token: creator,
      });
      t.clock.advance(30 * DAY);
      expect((await open(id)).status).toBe(200);

      t.clock.advance(1);
      const res = await open(id);

      expect(res.status).toBe(410);
      expect(res.body.message).toBe('This link has expired.');
      // The browser that created it keeps its request.
      expect((await view(id, { token: creator })).status).toBe(200);
    });

    it('counts the 30 days from when a solved request closed by itself', async () => {
      await t.claim(id);
      await t.resolve(id);
      // Closed by itself after 7 days, read only 37 days and a moment later.
      t.clock.advance(37 * DAY + 1);

      expect((await open(id)).status).toBe(410);
      expect(t.db.conversation(id).status).toBe('closed');
    });

    it('still works for a solved or long open request', async () => {
      t.clock.advance(400 * DAY);

      expect((await open(id)).status).toBe(200);
    });

    it('keeps the newest 20 tokens it gave', async () => {
      const tokens: string[] = [];
      for (let i = 0; i < 20; i++) {
        tokens.push((await open(id)).body.guestToken);
      }
      t.clock.advance(MINUTE);
      tokens.push((await open(id)).body.guestToken);

      expect(t.db.tokensOf(id)).toHaveLength(20);
      expect((await view(id, { token: tokens[0] })).status).toBe(404);
      expect((await view(id, { token: tokens[1] })).status).toBe(200);
      expect((await view(id, { token: tokens[20] })).status).toBe(200);
      expect((await view(id, { token: creator })).status).toBe(200);
    });

    it('allows 20 attempts a minute from one address', async () => {
      for (let i = 0; i < 20; i++) {
        expect((await open(id, 'wrong')).status).toBe(404);
      }

      expect((await open(id)).status).toBe(429);
      t.clock.advance(MINUTE);
      expect((await open(id)).status).toBe(200);
    });

    it('counts messages for the request, however many tokens it has', async () => {
      const second = (await open(id)).body.guestToken as string;
      const say = (token: string) =>
        t.call(
          'post',
          `support/conversations/${id}/messages`,
          { token },
          { message: 'hi' },
        );
      for (let i = 0; i < 20; i++) {
        expect((await say(creator)).status).toBe(201);
      }

      expect((await say(second)).status).toBe(429);
    });
  });

  describe('POST /api/me/support/link', () => {
    it('moves a request with the same address and a token to the account', async () => {
      const mine = await guestRequest(JAMIE);

      const res = await linkAccount({ ...jamie, token: mine.token });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ linked: 1 });
      expect(t.db.conversation(mine.id)).toMatchObject({
        customerId: 'customer-a',
        guestToken: null,
        guestEmail: JAMIE,
        status: 'waiting',
      });
      expect(t.db.eventsOf(mine.id).at(-1)).toMatchObject({
        fromStatus: 'waiting',
        toStatus: 'waiting',
        actorType: 'customer',
        actorId: 'customer-a',
        note: 'Linked to your account',
      });
      const detail = await view(mine.id, jamie);
      expect(detail.body.events.at(-1).note).toBe('Linked to your account');
      const list = await t.call('get', 'support/conversations', jamie);
      expect(list.body.conversations.map((row: any) => row.id)).toEqual([
        mine.id,
      ]);
    });

    it('ends the guest tokens and the emailed link', async () => {
      const mine = await guestRequest(JAMIE);
      const phone = (await open(mine.id)).body.guestToken as string;

      await linkAccount({ ...jamie, token: phone });

      expect(t.db.tokensOf(mine.id)).toEqual([]);
      expect((await view(mine.id, { token: mine.token })).status).toBe(404);
      expect((await view(mine.id, { token: phone })).status).toBe(404);
      const link = await open(mine.id);
      expect(link.status).toBe(410);
      expect(link.body.message).toMatch(/belongs to an account/);
      // For its owner the link simply works: the session opens the request.
      expect((await open(mine.id, signature(mine.id), jamie)).body).toEqual({
        guestToken: null,
      });
    });

    it('links nothing for the address alone', async () => {
      const mine = await guestRequest(JAMIE);

      const none = await linkAccount(jamie);
      const stranger = await linkAccount({
        ...jamie,
        token: generateGuestToken(),
      });

      expect(none.body).toEqual({ linked: 0 });
      expect(stranger.body).toEqual({ linked: 0 });
      expect(t.db.conversation(mine.id).customerId).toBeNull();
    });

    it('links nothing with another address, even with the token', async () => {
      const other = await guestRequest('someone.else@example.com');

      const res = await linkAccount({ ...jamie, token: other.token });

      expect(res.body).toEqual({ linked: 0 });
      expect(t.db.conversation(other.id).customerId).toBeNull();
      expect((await view(other.id, { token: other.token })).status).toBe(200);
    });

    it('links nothing while Supabase has not confirmed the address', async () => {
      const mine = await guestRequest(JAMIE);
      t.confirmed.set('customer-a', null);

      const res = await linkAccount({ ...jamie, token: mine.token });

      expect(res.body).toEqual({ linked: 0 });
      expect(t.db.conversation(mine.id).customerId).toBeNull();
    });

    it('moves several at once, closed ones too, and only those', async () => {
      const first = await guestRequest(JAMIE);
      await t.call('post', `support/conversations/${first.id}/close`, {
        token: first.token,
      });
      const second = await guestRequest(JAMIE);
      const foreign = await guestRequest('dana@example.com');
      const untouched = await guestRequest(JAMIE);

      const res = await linkAccount({
        ...jamie,
        token: [first.token, second.token, foreign.token].join(','),
      });

      expect(res.body).toEqual({ linked: 2 });
      expect(
        [first, second, foreign, untouched].map(
          (row) => t.db.conversation(row.id).customerId,
        ),
      ).toEqual(['customer-a', 'customer-a', null, null]);
    });

    it('does nothing the second time', async () => {
      const mine = await guestRequest(JAMIE);
      await linkAccount({ ...jamie, token: mine.token });

      const res = await linkAccount({ ...jamie, token: mine.token });

      expect(res.body).toEqual({ linked: 0 });
      expect(t.db.eventsOf(mine.id)).toHaveLength(2);
    });

    it('keeps the place in the queue', async () => {
      const mine = await guestRequest(JAMIE);
      t.clock.advance(MINUTE);
      await guestRequest('dana@example.com');
      t.clock.advance(MINUTE);

      await linkAccount({ ...jamie, token: mine.token });

      const queue = await t.call('get', 'staff/support/queue', sam);
      expect(queue.body.waiting[0]).toMatchObject({
        id: mine.id,
        customerName: 'Jamie Rivera',
        waitingSince: '2026-12-01T09:00:00.000Z',
        isReopened: false,
      });
    });

    it('can leave a customer with two open requests, and creating returns the newest', async () => {
      const own = await t.customerRequest();
      const guest = await guestRequest(JAMIE);

      expect(
        (await linkAccount({ ...jamie, token: guest.token })).body.linked,
      ).toBe(1);

      const again = await t.call('post', 'support/conversations', jamie, {
        message: 'hello',
      });
      expect(again.status).toBe(200);
      expect(again.body.conversation.id).toBe(Math.max(own, guest.id));
    });

    it('ends an open guest stream and tells the agents', async () => {
      const mine = await guestRequest(JAMIE);
      const guestStream = await t.openStream(
        `support/conversations/${mine.id}/stream?ticket=${await t.ticket({ token: mine.token }, mine.id)}`,
      );
      await guestStream.next('status');
      const agent = await t.openStream(
        `staff/support/stream?ticket=${await t.ticket(sam)}`,
      );
      await agent.next('queue');

      await linkAccount({ ...jamie, token: mine.token });

      await guestStream.ended;
      expect(
        await agent.next('queue', (data) => data.reason === 'updated'),
      ).toEqual({
        reason: 'updated',
        conversationId: mine.id,
        status: 'waiting',
      });
    });

    it.each([
      ['a guest', {}, 401],
      ['an agent', { user: 'agent-sam' }, 403],
      ['a product manager', { user: 'product' }, 403],
      ['a broken session', { user: 'nobody' }, 401],
    ])('answers %s with %j and %i', async (_name, who, status) => {
      const mine = await guestRequest(JAMIE);

      const res = await linkAccount({ ...who, token: mine.token });

      expect(res.status).toBe(status);
      expect(t.db.conversation(mine.id).customerId).toBeNull();
    });
  });
});

function bigints(_key: string, value: unknown) {
  return typeof value === 'bigint' ? value.toString() : value;
}
