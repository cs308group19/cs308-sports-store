import {
  hashGuestToken,
  generateGuestToken,
} from '../src/support/support.token.js';
import { createSupportApp, DAY, MINUTE } from './helpers/support-app.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change the hours.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;

/**
 * SCRUM-47. The customer and guest routes through the real guards, pipes and routing, against an
 * in-memory database.
 */
describe('Support for customers and guests (e2e)', () => {
  let t: App;
  const customerA = { user: 'customer-a' };
  const customerB = { user: 'customer-b' };
  const guest = { name: 'Gus Guest', email: 'gus@example.com' };

  beforeEach(async () => {
    t = await createSupportApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const create = (who: object, body: object) =>
    t.call('post', 'support/conversations', who, body);
  const view = (id: number, who: object) =>
    t.call('get', `support/conversations/${id}`, who);
  const say = (id: number, who: object, message = 'Any news?') =>
    t.call('post', `support/conversations/${id}/messages`, who, { message });
  const closeRequest = (id: number, who: object) =>
    t.call('post', `support/conversations/${id}/close`, who);
  const list = (who: object) => t.call('get', 'support/conversations', who);

  /** A request that agent Sam has solved. */
  async function solved(id: number) {
    expect((await t.claim(id)).status).toBe(200);
    expect((await t.resolve(id)).status).toBe(200);
  }

  describe('POST /api/support/conversations', () => {
    it('starts a guest request and shows the token once', async () => {
      const res = await create(
        {},
        {
          message: '  My racket arrived broken  ',
          name: ' Gus Guest ',
          email: 'Gus@Example.com',
        },
      );

      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({
        conversation: {
          id: 1,
          status: 'waiting',
          preview: 'My racket arrived broken',
          createdAt: '2026-12-01T09:00:00.000Z',
          lastMessageAt: '2026-12-01T09:00:00.000Z',
          resolvedAt: null,
          closedAt: null,
        },
        guestToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        queuePosition: 1,
        isOpenNow: true,
        nextOpenAt: null,
      });
      const stored = t.db.conversation(1);
      expect(stored).toMatchObject({
        customerId: null,
        guestName: 'Gus Guest',
        guestEmail: 'gus@example.com',
        guestToken: hashGuestToken(res.body.guestToken),
      });
      expect(JSON.stringify(t.db.data, bigints)).not.toContain(
        res.body.guestToken,
      );
      expect(t.db.eventsOf(1)).toMatchObject([
        { fromStatus: null, toStatus: 'waiting', actorType: 'guest' },
      ]);
      expect(t.db.messagesOf(1)).toMatchObject([
        { senderType: 'guest', senderId: null },
      ]);
    });

    it('takes the customer from the session', async () => {
      const res = await create(customerA, { message: 'Where is my order?' });

      expect(res.status).toBe(201);
      expect(res.body).not.toHaveProperty('guestToken');
      expect(t.db.conversation(1)).toMatchObject({
        customerId: 'customer-a',
        guestToken: null,
        guestName: null,
        guestEmail: null,
      });
      expect(t.db.eventsOf(1)).toMatchObject([
        { actorType: 'customer', actorId: 'customer-a' },
      ]);
    });

    it.each([
      ['no name or email', {}],
      ['no email', { name: 'Gus' }],
      ['no name', { email: 'gus@example.com' }],
    ])('asks a guest with %s for them', async (_name, body) => {
      const res = await create({}, { message: 'help', ...body });

      expect(res.status).toBe(400);
      expect(t.db.data.conversations).toEqual([]);
    });

    it.each([
      ['name', { name: 'Someone Else' }],
      ['email', { email: 'else@example.com' }],
      ['customerId', { customerId: 'customer-b' }],
      ['status', { status: 'active' }],
    ])('refuses a signed-in customer who sends %s', async (_name, body) => {
      const res = await create(customerA, { message: 'help', ...body });

      expect(res.status).toBe(400);
      expect(t.db.data.conversations).toEqual([]);
    });

    it.each([
      ['an empty message', { message: '   ' }],
      ['a long message', { message: 'a'.repeat(2001) }],
      ['a bad email', { message: 'hi', email: 'nope' }],
      [
        'eleven Rally messages',
        {
          message: 'hi',
          rallyTranscript: Array.from({ length: 11 }, () => ({
            role: 'user',
            content: 'q',
          })),
        },
      ],
    ])('refuses %s', async (_name, body) => {
      expect((await create({}, { ...guest, ...body })).status).toBe(400);
      expect(t.db.data.conversations).toEqual([]);
    });

    it('treats staff as visitors without an account', async () => {
      expect(
        (await create({ user: 'product' }, { message: 'hi' })).status,
      ).toBe(400);
      const res = await create(
        { user: 'product' },
        { message: 'hi', ...guest },
      );
      expect(res.status).toBe(201);
      expect(t.db.conversation(1).customerId).toBeNull();
    });

    it('keeps the Rally conversation as one context message', async () => {
      const { id, token } = await t.guestRequest('Can a person help?', {
        rallyTranscript: [
          { role: 'user', content: 'Where is my order?' },
          { role: 'assistant', content: 'Please sign in to see it.' },
        ],
      });

      const res = await view(id, { token });
      expect(res.body.messages).toEqual([
        {
          id: 1,
          senderType: 'context',
          senderName: null,
          body: 'Customer: Where is my order?\n\nRally: Please sign in to see it.',
          createdAt: '2026-12-01T09:00:00.000Z',
          attachments: [],
        },
        expect.objectContaining({
          senderType: 'guest',
          body: 'Can a person help?',
        }),
      ]);
      expect(res.body.conversation.preview).toBe('Can a person help?');
    });

    it('takes the largest valid first message', async () => {
      const long = '🎾'.repeat(2000);
      const res = await create(
        {},
        {
          ...guest,
          message: long,
          rallyTranscript: Array.from({ length: 10 }, () => ({
            role: 'assistant',
            content: long,
          })),
        },
      );

      expect(res.status).toBe(201);
    });

    it('refuses a body over 128 kB', async () => {
      const res = await create({}, { ...guest, message: 'a'.repeat(140_000) });

      expect(res.status).toBe(413);
    });

    it('returns the open request instead of a second one', async () => {
      const id = await t.customerRequest();
      await t.claim(id);

      const res = await create(customerA, { message: 'Another question' });

      expect(res.status).toBe(200);
      expect(res.body.conversation).toMatchObject({ id, status: 'active' });
      expect(res.body.queuePosition).toBeNull();
      expect(t.db.data.conversations).toHaveLength(1);
      expect(t.db.messagesOf(id)).toHaveLength(1);
    });

    it('returns a guest their open request without a new token', async () => {
      const first = await t.guestRequest();

      const res = await create(
        { token: first.token },
        { message: 'again', ...guest },
      );

      expect(res.status).toBe(200);
      expect(res.body.conversation.id).toBe(first.id);
      expect(res.body).not.toHaveProperty('guestToken');
      expect(t.db.data.conversations).toHaveLength(1);
    });

    it('does not hand an open request to another customer or token', async () => {
      await t.customerRequest('customer-a');
      await t.guestRequest();

      expect((await create(customerB, { message: 'mine' })).status).toBe(201);
      const stranger = await create(
        { token: generateGuestToken() },
        { message: 'mine', ...guest },
      );
      expect(stranger.status).toBe(201);
      expect(t.db.data.conversations).toHaveLength(4);
    });

    it.each(['solved', 'closed'])(
      'allows a new request after the last one is %s',
      async (state) => {
        const id = await t.customerRequest();
        if (state === 'solved') await solved(id);
        else await closeRequest(id, customerA);

        expect((await create(customerA, { message: 'new' })).status).toBe(201);
      },
    );

    it('accepts requests outside opening hours the same way', async () => {
      // Saturday noon in Istanbul.
      t.clock.set('2026-12-05T09:00:00.000Z');

      const res = await create({}, { message: 'weekend', ...guest });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        conversation: { status: 'waiting' },
        queuePosition: 1,
        isOpenNow: false,
        nextOpenAt: '2026-12-07T06:00:00.000Z',
      });
    });

    it('lets one address create 5 guest requests an hour', async () => {
      for (let i = 0; i < 5; i++) await t.guestRequest();

      const sixth = await create({}, { message: 'six', ...guest });
      expect(sixth.status).toBe(429);
      expect(t.db.data.conversations).toHaveLength(5);

      // Signed-in customers are not counted by address.
      expect((await create(customerA, { message: 'hi' })).status).toBe(201);

      t.clock.advance(60 * MINUTE);
      expect((await create({}, { message: 'later', ...guest })).status).toBe(
        201,
      );
    });

    it('does not count a returned open request or a refused one', async () => {
      const first = await t.guestRequest();
      for (let i = 0; i < 10; i++) {
        await create({ token: first.token }, { message: 'hi', ...guest });
        await create({}, { message: '' });
      }
      for (let i = 0; i < 4; i++) await t.guestRequest();
    });
  });

  describe('the message limit', () => {
    it('stops the 21st message of a minute from a customer', async () => {
      const id = await t.customerRequest();
      for (let i = 0; i < 19; i++) {
        expect((await say(id, customerA)).status).toBe(201);
      }

      const res = await say(id, customerA);

      expect(res.status).toBe(429);
      expect(res.body.message).toMatch(/Too many messages/);
      expect(t.db.messagesOf(id)).toHaveLength(20);
      t.clock.advance(MINUTE);
      expect((await say(id, customerA)).status).toBe(201);
    });

    it('counts a guest by the token that opens the request', async () => {
      const { id, token } = await t.guestRequest();
      for (let i = 0; i < 20; i++) {
        expect((await say(id, { token })).status).toBe(201);
      }

      // Extra made-up tokens do not buy a new limit.
      const padded = `${generateGuestToken()},${token}`;
      expect((await say(id, { token: padded })).status).toBe(429);
    });

    it('limits an agent too', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      const reply = () =>
        t.call(
          'post',
          `staff/support/conversations/${id}/messages`,
          { user: 'agent-sam' },
          { message: 'ok' },
        );
      for (let i = 0; i < 20; i++) expect((await reply()).status).toBe(201);

      expect((await reply()).status).toBe(429);
    });
  });

  describe('GET /api/support/conversations', () => {
    it('lists a customer their own requests, newest first', async () => {
      const first = await t.customerRequest('customer-a', 'first');
      await closeRequest(first, customerA);
      await t.customerRequest('customer-b', 'not yours');
      await t.guestRequest('a guest');
      t.clock.advance(MINUTE);
      const second = await t.customerRequest('customer-a', 'second');

      const res = await list(customerA);

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body.conversations.map((row: any) => row.id)).toEqual([
        second,
        first,
      ]);
      expect(res.body.conversations[0]).toMatchObject({
        preview: 'second',
        status: 'waiting',
      });
      expect(res.body.isOpenNow).toBe(true);
    });

    it('lists a guest only the requests their tokens open', async () => {
      const one = await t.guestRequest('one');
      const two = await t.guestRequest('two');
      await t.guestRequest('someone else');
      await t.customerRequest();

      const res = await list({ token: `${one.token}, ${two.token}` });

      expect(res.body.conversations.map((row: any) => row.id)).toEqual([
        two.id,
        one.id,
      ]);
    });

    it.each([
      ['no token', () => ({})],
      ['a made-up token', () => ({ token: generateGuestToken() })],
      ['rubbish', () => ({ token: 'abc' })],
      ['a staff session', () => ({ user: 'agent-sam' })],
      ['a broken session', () => ({ user: 'nobody' })],
    ])('lists nothing with %s', async (_name, who) => {
      await t.guestRequest();
      await t.customerRequest();

      const res = await list(who());

      expect(res.status).toBe(200);
      expect(res.body.conversations).toEqual([]);
    });

    it('never lists the stored hash as a token', async () => {
      const { id } = await t.guestRequest();

      const res = await list({ token: t.db.conversation(id).guestToken });

      expect(res.body.conversations).toEqual([]);
    });

    it('does not let a customer list requests by token', async () => {
      const { token } = await t.guestRequest();

      const res = await list({ ...customerA, token });

      expect(res.body.conversations).toEqual([]);
    });

    it('takes at most 20 tokens', async () => {
      const tokens = Array.from({ length: 21 }, generateGuestToken);

      expect((await list({ token: tokens.join(',') })).status).toBe(400);
      expect((await list({ token: tokens.slice(1).join(',') })).status).toBe(
        200,
      );
    });
  });

  describe('who may open a request', () => {
    const routes: [string, (id: number | string, who: object) => any][] = [
      [
        'GET :id',
        (id, who) => t.call('get', `support/conversations/${id}`, who),
      ],
      [
        'POST :id/messages',
        (id, who) =>
          t.call('post', `support/conversations/${id}/messages`, who, {
            message: 'hi',
          }),
      ],
      [
        'POST :id/close',
        (id, who) => t.call('post', `support/conversations/${id}/close`, who),
      ],
      [
        'POST stream-ticket',
        (id, who) =>
          t.call('post', 'support/stream-ticket', who, { conversationId: id }),
      ],
    ];

    describe.each(routes)('%s', (_name, send) => {
      let mine: { id: number; token: string };
      let other: { id: number; token: string };
      let ofA: number;

      beforeEach(async () => {
        mine = await t.guestRequest('mine');
        other = await t.guestRequest('other');
        ofA = await t.customerRequest('customer-a');
      });

      /** 404 and not a thing changed. */
      async function refused(id: number, who: object) {
        const before = JSON.stringify(t.db.data, bigints);
        const res = await send(id, who);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Support request not found.');
        expect(JSON.stringify(t.db.data, bigints)).toBe(before);
      }

      it('opens a guest request with its token', async () => {
        expect(
          (await send(mine.id, { token: mine.token })).status,
        ).toBeLessThan(300);
      });

      it('opens it with the right token among several', async () => {
        const res = await send(mine.id, {
          token: `${other.token},${mine.token}`,
        });
        expect(res.status).toBeLessThan(300);
      });

      it("refuses another request's token", async () => {
        await refused(mine.id, { token: other.token });
      });

      it('refuses a wrong token, the stored hash and no token', async () => {
        await refused(mine.id, { token: generateGuestToken() });
        await refused(mine.id, {
          token: t.db.conversation(mine.id).guestToken,
        });
        await refused(mine.id, {});
      });

      it('refuses customers and staff without the token', async () => {
        await refused(mine.id, customerA);
        await refused(mine.id, { user: 'agent-sam' });
      });

      it('opens a customer request for that customer only', async () => {
        await refused(ofA, customerB);
        await refused(ofA, { token: mine.token });
        await refused(ofA, {});
        await refused(ofA, { user: 'agent-sam' });
        await refused(ofA, { user: 'sales' });
        expect((await send(ofA, customerA)).status).toBeLessThan(300);
      });

      it('answers the same for a request that does not exist', async () => {
        await refused(999, customerA);
        await refused(999, { token: mine.token });
      });

      it('refuses an id that cannot exist', async () => {
        expect((await send(0, customerA)).status).toBe(400);
      });

      it('does not close an expired request for a stranger', async () => {
        await solved(ofA);
        t.clock.advance(8 * DAY);

        await refused(ofA, customerB);
        expect(t.db.conversation(ofA).status).toBe('resolved');
      });
    });
  });

  describe('GET /api/support/conversations/:id', () => {
    it('shows the queue position while waiting', async () => {
      await t.guestRequest('ahead');
      t.clock.advance(MINUTE);
      const id = await t.customerRequest();

      const res = await view(id, customerA);

      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({
        conversation: expect.objectContaining({ id, status: 'waiting' }),
        messages: [
          {
            id: 2,
            senderType: 'customer',
            senderName: null,
            body: 'Where is my order?',
            createdAt: '2026-12-01T09:01:00.000Z',
            attachments: [],
          },
        ],
        events: [
          {
            id: 2,
            fromStatus: null,
            toStatus: 'waiting',
            actorType: 'customer',
            actorName: null,
            note: null,
            createdAt: '2026-12-01T09:01:00.000Z',
          },
        ],
        queuePosition: 2,
        agentName: null,
        lastHandledBy: null,
        isOpenNow: true,
        nextOpenAt: null,
      });
    });

    it('shows only the first name of the agent', async () => {
      const id = await t.customerRequest();
      await t.claim(id);
      await t.call(
        'post',
        `staff/support/conversations/${id}/messages`,
        { user: 'agent-sam' },
        { message: 'Hello, I am checking.' },
      );

      const res = await view(id, customerA);

      expect(res.body.agentName).toBe('Sam');
      expect(res.body.queuePosition).toBeNull();
      expect(res.body.messages.at(-1)).toMatchObject({
        senderType: 'agent',
        senderName: 'Sam',
      });
      expect(res.body.events.at(-1)).toMatchObject({
        toStatus: 'active',
        actorType: 'agent',
        actorName: 'Sam',
      });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('agent-sam');
      expect(text).not.toContain('Sam Support');
    });

    it('moves the queue along as requests are claimed', async () => {
      const first = await t.guestRequest();
      t.clock.advance(MINUTE);
      const id = await t.customerRequest();
      await t.claim(first.id);

      expect((await view(id, customerA)).body.queuePosition).toBe(1);
    });
  });

  describe('replies and the seven days', () => {
    let id: number;

    beforeEach(async () => {
      id = await t.customerRequest();
    });

    it.each(['waiting', 'active'])(
      'adds a message to a %s request',
      async (status) => {
        if (status === 'active') await t.claim(id);
        t.clock.advance(MINUTE);

        const res = await say(id, customerA, '  One more thing  ');

        expect(res.status).toBe(201);
        expect(res.body.message).toMatchObject({
          senderType: 'customer',
          body: 'One more thing',
        });
        expect(res.body.conversation).toMatchObject({
          status,
          lastMessageAt: '2026-12-01T09:01:00.000Z',
        });
        expect(t.db.eventsOf(id)).toHaveLength(status === 'active' ? 2 : 1);
      },
    );

    it('reopens a solved request within seven days', async () => {
      await solved(id);
      t.clock.advance(7 * DAY - 1);

      const res = await say(id, customerA, 'It happened again');

      expect(res.status).toBe(201);
      expect(res.body.conversation).toMatchObject({
        status: 'waiting',
        resolvedAt: null,
      });
      expect(res.body.queuePosition).toBe(1);
      expect(t.db.conversation(id)).toMatchObject({
        assignedAgentId: null,
        claimedAt: null,
        resolvedAt: null,
      });
      expect(t.db.eventsOf(id).at(-1)).toMatchObject({
        fromStatus: 'resolved',
        toStatus: 'waiting',
        actorType: 'customer',
      });
      const detail = await view(id, customerA);
      expect(detail.body.agentName).toBeNull();
      expect(detail.body.lastHandledBy).toBe('Sam');
    });

    it('reopens a solved guest request', async () => {
      const mine = await t.guestRequest();
      await solved(mine.id);

      const res = await say(mine.id, { token: mine.token });

      expect(res.body.conversation.status).toBe('waiting');
      expect(t.db.eventsOf(mine.id).at(-1)).toMatchObject({
        actorType: 'guest',
        actorId: null,
      });
    });

    it('refuses a reply after seven days and closes the request', async () => {
      await solved(id);
      t.clock.advance(7 * DAY);

      const res = await say(id, customerA);

      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This request is closed.');
      expect(t.db.messagesOf(id)).toHaveLength(1);
      expect(t.db.conversation(id)).toMatchObject({ status: 'closed' });
      expect(t.db.eventsOf(id).at(-1)).toMatchObject({
        fromStatus: 'resolved',
        toStatus: 'closed',
        actorType: 'system',
        actorId: null,
      });
    });

    it('does not reopen into a second open request', async () => {
      await solved(id);
      const newer = (await create(customerA, { message: 'new' })).body
        .conversation.id;

      const res = await say(id, customerA);

      expect(res.status).toBe(409);
      expect(res.body.openConversationId).toBe(newer);
      expect(t.db.conversation(id).status).toBe('resolved');
      expect(t.db.messagesOf(id)).toHaveLength(1);
    });

    it('refuses an empty reply', async () => {
      expect((await say(id, customerA, '  ')).status).toBe(400);
    });

    it.each<[string, (id: number) => Promise<unknown>]>([
      ['list', () => list(customerA)],
      ['detail', (id) => view(id, customerA)],
      [
        'stream ticket',
        (id) =>
          t.call('post', 'support/stream-ticket', customerA, {
            conversationId: id,
          }),
      ],
      [
        'agent detail',
        (id) =>
          t.call('get', `staff/support/conversations/${id}`, {
            user: 'agent-kim',
          }),
      ],
    ])(
      'closes an expired request when the %s reads it',
      async (_name, read) => {
        await solved(id);
        t.clock.advance(7 * DAY - 1);
        await read(id);
        expect(t.db.conversation(id).status).toBe('resolved');

        // A month later, it still counts as closed at the end of its seven days.
        t.clock.advance(30 * DAY);
        await read(id);

        expect(t.db.conversation(id)).toMatchObject({
          status: 'closed',
          closedAt: new Date('2026-12-08T09:00:00.000Z'),
        });
        await read(id);
        expect(
          t.db.eventsOf(id).filter((row) => row.toStatus === 'closed'),
        ).toHaveLength(1);
      },
    );

    it('lists an expired request as closed', async () => {
      await solved(id);
      t.clock.advance(7 * DAY);

      const res = await list(customerA);

      expect(res.body.conversations[0]).toMatchObject({
        status: 'closed',
        closedAt: '2026-12-08T09:00:00.000Z',
      });
    });
  });

  describe('POST /api/support/conversations/:id/close', () => {
    it.each(['waiting', 'active', 'resolved'])(
      'closes a %s request',
      async (status) => {
        const id = await t.customerRequest();
        if (status === 'active') await t.claim(id);
        if (status === 'resolved') await solved(id);

        const res = await closeRequest(id, customerA);

        expect(res.status).toBe(200);
        expect(res.body.conversation).toMatchObject({
          status: 'closed',
          closedAt: '2026-12-01T09:00:00.000Z',
        });
        expect(res.body.queuePosition).toBeNull();
        expect(t.db.eventsOf(id).at(-1)).toMatchObject({
          fromStatus: status,
          toStatus: 'closed',
          actorType: 'customer',
        });
      },
    );

    it('keeps a closed request read-only for everyone', async () => {
      const { id, token } = await t.guestRequest();
      await t.claim(id);
      await closeRequest(id, { token });
      const before = JSON.stringify(t.db.data, bigints);
      const sam = { user: 'agent-sam' };
      const staff = (action: string, body?: object) =>
        t.call(
          'post',
          `staff/support/conversations/${id}/${action}`,
          sam,
          body,
        );

      const answers = [
        await say(id, { token }),
        await closeRequest(id, { token }),
        await staff('claim'),
        await staff('release'),
        await staff('resolve'),
        await staff('messages', { message: 'late' }),
      ];

      expect(answers.map((res) => res.status)).toEqual(answers.map(() => 409));
      expect(JSON.stringify(t.db.data, bigints)).toBe(before);
      expect((await view(id, { token })).status).toBe(200);
    });
  });

  describe('logs', () => {
    it('never contain message bodies, emails or tokens', async () => {
      const written: string[] = [];
      const keep = (chunk: unknown) => {
        written.push(String(chunk));
        return true;
      };
      const out = vi.spyOn(process.stdout, 'write').mockImplementation(keep);
      const err = vi.spyOn(process.stderr, 'write').mockImplementation(keep);
      const secretBody = 'secret-body-5150';
      try {
        const { id, token } = await t.guestRequest(secretBody);
        await view(id, { token });
        await say(id, { token: generateGuestToken() }, secretBody);
        // A database error that quotes the query, as Prisma's errors can.
        t.db.client.supportConversation.findUnique = async () => {
          throw Object.assign(
            new Error(`Invalid value ${secretBody} gus@example.com ${token}`),
            { name: 'PrismaClientKnownRequestError', code: 'P2000' },
          );
        };
        const res = await say(id, { token }, secretBody);

        expect(res.status).toBe(500);
        expect(res.body).toEqual({
          statusCode: 500,
          message: 'Internal Server Error',
        });
        const logs = written.join('');
        expect(logs).toContain(
          'Support request failed: PrismaClientKnownRequestError (P2000)',
        );
        expect(logs).not.toContain(secretBody);
        expect(logs).not.toContain('gus@example.com');
        expect(logs).not.toContain(token);
        expect(logs).not.toContain(hashGuestToken(token));
      } finally {
        out.mockRestore();
        err.mockRestore();
      }
    });
  });
});

function bigints(_key: string, value: unknown) {
  return typeof value === 'bigint' ? value.toString() : value;
}
