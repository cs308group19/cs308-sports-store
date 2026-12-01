import { createSupportApp, DAY, MINUTE } from './helpers/support-app.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change the hours.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;

/** SCRUM-47 and SCRUM-49. Stream tickets and Server-Sent Events over real connections. */
describe('Support live updates (e2e)', () => {
  let t: App;
  const sam = { user: 'agent-sam' };
  const kim = { user: 'agent-kim' };
  const jamie = { user: 'customer-a' };

  beforeEach(async () => {
    t = await createSupportApp();
  });

  afterEach(async () => {
    await t.close();
  });

  const conversationUrl = (id: number, ticket: string) =>
    `support/conversations/${id}/stream?ticket=${ticket}`;
  const agentUrl = (ticket: string) => `staff/support/stream?ticket=${ticket}`;
  const askTicket = (who: object, body: object = {}) =>
    t.call('post', 'support/stream-ticket', who, body);

  async function watch(id: number, who: object) {
    const stream = await t.openStream(
      conversationUrl(id, await t.ticket(who, id)),
    );
    await stream.next('status');
    return stream;
  }

  async function watchAsAgent(who: object = sam) {
    const stream = await t.openStream(agentUrl(await t.ticket(who)));
    await stream.next('queue');
    return stream;
  }

  const reply = (id: number, message: string, who: object = sam) =>
    t.call('post', `staff/support/conversations/${id}/messages`, who, {
      message,
    });
  const say = (id: number, who: object, message: string) =>
    t.call('post', `support/conversations/${id}/messages`, who, { message });

  describe('POST /api/support/stream-ticket', () => {
    it('gives an owner a ticket for 60 seconds', async () => {
      const id = await t.customerRequest();

      const res = await askTicket(jamie, { conversationId: id });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({
        ticket: expect.any(String),
        expiresInSeconds: 60,
      });
    });

    it('never puts a token or its hash in a ticket', async () => {
      const { id, token } = await t.guestRequest();

      const ticket = await t.ticket({ token }, id);

      const payload = Buffer.from(ticket.split('.')[0], 'base64url').toString();
      expect(ticket).not.toContain(token);
      expect(payload).not.toContain(t.db.conversation(id).guestToken);
    });

    it.each([
      ['an agent', sam, 200],
      ['a guest', {}, 401],
      ['a broken session', { user: 'nobody' }, 401],
      ['a customer', jamie, 403],
      ['a product manager', { user: 'product' }, 403],
    ])(
      'answers %s asking for the agent stream with %j and %i',
      async (_name, who, status) => {
        expect((await askTicket(who)).status).toBe(status);
      },
    );

    it('refuses a conversation id that is not one', async () => {
      expect((await askTicket(jamie, { conversationId: 'x' })).status).toBe(
        400,
      );
    });
  });

  describe('opening a stream', () => {
    let id: number;
    let other: { id: number; token: string };

    beforeEach(async () => {
      id = await t.customerRequest();
      other = await t.guestRequest();
    });

    /** A refused stream is a plain JSON error, never an event stream. */
    async function expectRefused(url: string, status: number) {
      const stream = await t.openStream(url);
      await stream.ended;
      expect(stream.status).toBe(status);
      expect(stream.contentType).toContain('application/json');
      expect(JSON.parse(stream.text()).statusCode).toBe(status);
    }

    it('sends the current status first', async () => {
      const stream = await watch(id, jamie);

      expect(stream.status).toBe(200);
      expect(stream.contentType).toContain('text/event-stream');
      expect(stream.events[0]).toEqual({
        type: 'status',
        data: {
          conversationId: id,
          status: 'waiting',
          resolvedAt: null,
          closedAt: null,
          queuePosition: 1,
          agentName: null,
          lastHandledBy: null,
          isOpenNow: true,
          nextOpenAt: null,
          event: null,
        },
      });
    });

    it('needs a ticket', async () => {
      await expectRefused(`support/conversations/${id}/stream`, 401);
      await expectRefused(conversationUrl(id, 'nonsense'), 401);
      await expectRefused('staff/support/stream', 401);
      await expectRefused(agentUrl('nonsense'), 401);
    });

    it('needs the ticket for this conversation', async () => {
      const ticket = await t.ticket({ token: other.token }, other.id);

      await expectRefused(conversationUrl(id, ticket), 401);
    });

    it('does not take a session or a guest token instead', async () => {
      await expectRefused(conversationUrl(other.id, other.token), 401);
    });

    it('does not mix up the two kinds of ticket', async () => {
      await expectRefused(conversationUrl(id, await t.ticket(sam)), 401);
      await expectRefused(agentUrl(await t.ticket(jamie, id)), 401);
    });

    it('refuses an expired ticket', async () => {
      const mine = await t.ticket(jamie, id);
      const staff = await t.ticket(sam);
      t.clock.advance(MINUTE);

      await expectRefused(conversationUrl(id, mine), 401);
      await expectRefused(agentUrl(staff), 401);
    });

    it('refuses a ticket after the request changed owner', async () => {
      const ticket = await t.ticket({ token: other.token }, other.id);
      t.db.conversation(other.id).guestToken = null;

      await expectRefused(conversationUrl(other.id, ticket), 404);
    });

    it('refuses an agent who lost the role', async () => {
      const ticket = await t.ticket(sam);
      t.db.data.profiles.find((row) => row.id === 'agent-sam')!.role =
        'customer';

      await expectRefused(agentUrl(ticket), 403);
    });

    it('closes an expired request when its stream opens', async () => {
      await t.claim(id);
      await t.resolve(id);
      const ticket = await t.ticket(jamie, id);
      // The ticket must still be alive when the seven days run out.
      t.db.conversation(id).resolvedAt = new Date(
        t.clock.now().getTime() - 7 * DAY,
      );

      const stream = await t.openStream(conversationUrl(id, ticket));

      expect(await stream.next('status')).toMatchObject({ status: 'closed' });
    });
  });

  describe('the stream of one request', () => {
    it('follows the claim, the reply and the solving', async () => {
      const { id, token } = await t.guestRequest();
      const stream = await watch(id, { token });

      await t.claim(id);
      const claimed = await stream.next(
        'status',
        (data) => data.status === 'active',
      );
      expect(claimed).toMatchObject({
        agentName: 'Sam',
        queuePosition: null,
        event: { fromStatus: 'waiting', actorName: 'Sam' },
      });

      await reply(id, 'I can help.');
      expect(await stream.next('message')).toEqual({
        conversationId: id,
        message: expect.objectContaining({
          senderType: 'agent',
          senderName: 'Sam',
          body: 'I can help.',
        }),
      });

      await t.resolve(id);
      await stream.next('status', (data) => data.status === 'resolved');

      await say(id, { token }, 'One more thing');
      await stream.next(
        'message',
        (data) => data.message.senderType === 'guest',
      );
      expect(
        stream.events.filter((event) => event.type === 'status').at(-1)!.data,
      ).toMatchObject({
        status: 'waiting',
        queuePosition: 1,
        lastHandledBy: 'Sam',
      });
      expect(stream.text()).not.toContain('agent-sam');
      expect(stream.text()).not.toContain('Sam Support');
    });

    it('reports the queue position as requests ahead leave', async () => {
      const first = await t.guestRequest();
      const id = await t.customerRequest();
      const stream = await watch(id, jamie);
      expect(stream.events[0].data.queuePosition).toBe(2);

      await t.claim(first.id);

      expect(await stream.next('queue')).toEqual({
        conversationId: id,
        queuePosition: 1,
        isOpenNow: true,
        nextOpenAt: null,
      });
    });

    it('carries nothing from other requests', async () => {
      const id = await t.customerRequest();
      const other = await t.guestRequest('private words');
      const stream = await watch(id, jamie);

      await t.claim(other.id);
      await reply(other.id, 'private answer');
      await t.claim(id);
      await stream.next('status', (data) => data.status === 'active');

      expect(stream.text()).not.toContain('private');
      for (const event of stream.events) {
        expect(event.data.conversationId).toBe(id);
      }
    });

    it('sends a heartbeat comment on a quiet connection', async () => {
      const id = await t.customerRequest();
      const stream = await watch(id, jamie);

      await stream.until(() => stream.comments.length >= 2);

      expect(stream.comments[0]).toBe('heartbeat');
    });

    it('ends when the app shuts down', async () => {
      const id = await t.customerRequest();
      const stream = await watch(id, jamie);
      const staff = await watchAsAgent();

      await t.app.close();

      await Promise.all([stream.ended, staff.ended]);
    });
  });

  describe('the stream of an agent', () => {
    it('reports every change to the queue', async () => {
      const stream = await watchAsAgent();
      expect(stream.events[0].data).toEqual({ reason: 'connected' });

      const id = await t.customerRequest();
      await t.claim(id, 'agent-kim');
      await t.call('post', `staff/support/conversations/${id}/release`, kim);
      await t.claim(id);
      await t.resolve(id);
      await say(id, jamie, 'again');
      await t.call('post', `support/conversations/${id}/close`, jamie);
      await stream.next('queue', (data) => data.reason === 'closed');

      expect(
        stream.events
          .filter((event) => event.type === 'queue')
          .slice(1)
          .map((event) => [event.data.reason, event.data.conversationId]),
      ).toEqual(
        [
          'created',
          'claimed',
          'released',
          'claimed',
          'resolved',
          'reopened',
          'closed',
        ].map((reason) => [reason, id]),
      );
    });

    it('sends messages only to the agent who has the request', async () => {
      const mine = await t.customerRequest('customer-a');
      const theirs = await t.customerRequest('customer-b');
      const waiting = await t.guestRequest();
      await t.claim(mine);
      await t.claim(theirs, 'agent-kim');
      const stream = await watchAsAgent(sam);

      await say(theirs, { user: 'customer-b' }, 'for Kim');
      await say(waiting.id, { token: waiting.token }, 'for nobody yet');
      await say(mine, jamie, 'for Sam');
      const received = await stream.next('message');

      expect(received).toEqual({
        conversationId: mine,
        message: expect.objectContaining({
          senderType: 'customer',
          senderName: 'Jamie Rivera',
          body: 'for Sam',
        }),
      });
      expect(
        stream.events.filter((event) => event.type === 'message'),
      ).toHaveLength(1);
    });

    it('ends at the next heartbeat when the role is taken away', async () => {
      const stream = await watchAsAgent();

      t.db.data.profiles.find((row) => row.id === 'agent-sam')!.role =
        'customer';

      await stream.ended;
    });
  });
});
