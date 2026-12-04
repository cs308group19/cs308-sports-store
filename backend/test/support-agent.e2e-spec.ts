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
 * SCRUM-49. The support agent routes through the real guards, pipes and routing, against an
 * in-memory database.
 */
describe('Support agents (e2e)', () => {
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

  const queue = (who: object = sam) =>
    t.call('get', 'staff/support/queue', who);
  const view = (id: number, who: object = sam) =>
    t.call('get', `staff/support/conversations/${id}`, who);
  const act = (
    id: number,
    action: 'claim' | 'release' | 'resolve' | 'messages',
    who: object = sam,
    body?: object,
  ) =>
    t.call(
      'post',
      `staff/support/conversations/${id}/${action}`,
      who,
      action === 'messages' ? (body ?? { message: 'Hello' }) : body,
    );

  describe.each([
    ['get', 'staff/support/queue'],
    ['get', 'staff/support/conversations/1'],
    ['post', 'staff/support/conversations/1/claim'],
    ['post', 'staff/support/conversations/1/release'],
    ['post', 'staff/support/conversations/1/messages'],
    ['post', 'staff/support/conversations/1/resolve'],
  ] as const)('%s /api/%s', (method, path) => {
    let token: string;

    beforeEach(async () => {
      token = (await t.guestRequest()).token;
    });

    const send = (who: object) =>
      t.call(
        method,
        path,
        who,
        path.endsWith('messages') ? { message: 'hi' } : undefined,
      );

    it.each(['customer-a', 'product', 'sales'])(
      'answers 403 to %s',
      async (user) => {
        const res = await send({ user });

        expect(res.status).toBe(403);
        expect(t.db.conversation(1).status).toBe('waiting');
        expect(t.db.messagesOf(1)).toHaveLength(1);
      },
    );

    it('answers 401 without a session, even with the guest token', async () => {
      expect((await send({})).status).toBe(401);
      expect((await send({ token })).status).toBe(401);
      expect((await send({ user: 'nobody' })).status).toBe(401);
    });
  });

  describe.each(['claim', 'release', 'messages', 'resolve'] as const)(
    'POST :id/%s',
    (action) => {
      it('answers 404 for a request that does not exist', async () => {
        expect((await act(999, action)).status).toBe(404);
      });

      it('answers 400 for an id that cannot exist', async () => {
        expect((await act(0, action)).status).toBe(400);
      });
    },
  );

  it('answers 404 for a request that does not exist', async () => {
    expect((await view(999)).status).toBe(404);
  });

  describe('GET /api/staff/support/queue', () => {
    it('lists waiting requests, the longest wait first', async () => {
      const guest = await t.guestRequest('Racket is broken', {
        rallyTranscript: [{ role: 'user', content: 'Rally, help' }],
      });
      t.clock.advance(MINUTE);
      const customer = await t.customerRequest();
      t.clock.advance(MINUTE);

      const res = await queue();

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({
        waiting: [
          {
            id: guest.id,
            customerName: 'Guest',
            preview: 'Racket is broken',
            waitingSince: '2026-12-01T09:00:00.000Z',
            waitingSeconds: 120,
            isReopened: false,
            lastHandledBy: null,
          },
          {
            id: customer,
            customerName: 'Jamie Rivera',
            preview: 'Where is my order?',
            waitingSince: '2026-12-01T09:01:00.000Z',
            waitingSeconds: 60,
            isReopened: false,
            lastHandledBy: null,
          },
        ],
        mine: [],
        isOpenNow: true,
        nextOpenAt: null,
      });
      expect(JSON.stringify(res.body)).not.toContain('gus@example.com');
    });

    it('lists only the requests this agent is working on', async () => {
      const first = await t.customerRequest('customer-a');
      const second = await t.customerRequest('customer-b');
      await act(first, 'claim', sam);
      await act(second, 'claim', kim);

      const res = await queue(sam);

      expect(res.body.waiting).toEqual([]);
      expect(res.body.mine).toEqual([
        {
          id: first,
          customerName: 'Jamie Rivera',
          preview: 'Where is my order?',
          claimedAt: '2026-12-01T09:00:00.000Z',
          lastMessageAt: '2026-12-01T09:00:00.000Z',
        },
      ]);
    });

    it('drops solved and closed requests', async () => {
      const first = await t.customerRequest('customer-a');
      const second = await t.customerRequest('customer-b');
      await act(first, 'claim');
      await act(first, 'resolve');
      await t.call('post', `support/conversations/${second}/close`, {
        user: 'customer-b',
      });

      const res = await queue();

      expect(res.body.waiting).toEqual([]);
      expect(res.body.mine).toEqual([]);
    });

    it('puts a released request at the back, with who had it', async () => {
      const first = await t.customerRequest('customer-a');
      t.clock.advance(MINUTE);
      const second = await t.customerRequest('customer-b');
      await act(first, 'claim');
      t.clock.advance(MINUTE);
      await act(first, 'release');

      const res = await queue();

      expect(res.body.waiting.map((row: any) => row.id)).toEqual([
        second,
        first,
      ]);
      expect(res.body.waiting[1]).toMatchObject({
        waitingSince: '2026-12-01T09:02:00.000Z',
        isReopened: false,
        lastHandledBy: 'Sam Support',
      });
    });

    it('tags a reopened request and counts its wait from the reply', async () => {
      const id = await t.customerRequest();
      await act(id, 'claim');
      await act(id, 'resolve');
      t.clock.advance(2 * DAY);
      await t.call('post', `support/conversations/${id}/messages`, jamie, {
        message: 'Still broken',
      });

      const res = await queue();

      expect(res.body.waiting).toEqual([
        expect.objectContaining({
          id,
          isReopened: true,
          waitingSince: '2026-12-03T09:00:00.000Z',
          waitingSeconds: 0,
          lastHandledBy: 'Sam Support',
          preview: 'Where is my order?',
        }),
      ]);
    });

    it('says when the team is closed', async () => {
      t.clock.set('2026-12-01T15:00:00.000Z');

      const res = await queue();

      expect(res.body).toMatchObject({
        isOpenNow: false,
        nextOpenAt: '2026-12-02T06:00:00.000Z',
      });
    });
  });

  describe('GET /api/staff/support/conversations/:id', () => {
    it('shows any agent the guest, the transcript and the history', async () => {
      const { id } = await t.guestRequest('Help', {
        rallyTranscript: [{ role: 'user', content: 'Rally, help' }],
      });
      await act(id, 'claim', sam);

      const res = await view(id, kim);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        conversation: {
          id,
          status: 'active',
          claimedAt: '2026-12-01T09:00:00.000Z',
        },
        customer: {
          type: 'guest',
          name: 'Gus Guest',
          email: 'gus@example.com',
        },
        assignedAgent: { id: 'agent-sam', name: 'Sam Support' },
        isMine: false,
        queuePosition: null,
        lastHandledBy: null,
        messages: [
          { senderType: 'context', senderName: null },
          { senderType: 'guest', senderName: 'Gus Guest' },
        ],
        events: [
          { actorType: 'guest', actorName: 'Gus Guest' },
          { actorType: 'agent', actorName: 'Sam Support' },
        ],
      });
      expect(JSON.stringify(res.body)).not.toContain('guestToken');
      expect(JSON.stringify(res.body)).not.toContain(
        t.db.conversation(id).guestToken,
      );
    });

    it('shows a customer by name and email', async () => {
      const id = await t.customerRequest();

      const res = await view(id);

      expect(res.body.customer).toEqual({
        type: 'customer',
        name: 'Jamie Rivera',
        email: 'customer-a@example.com',
      });
      expect(res.body.queuePosition).toBe(1);
      expect(res.body.isMine).toBe(false);
    });
  });

  describe('claiming', () => {
    it('gives a waiting request to the agent', async () => {
      const id = await t.customerRequest();

      const res = await act(id, 'claim');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        conversation: { status: 'active' },
        isMine: true,
        assignedAgent: { name: 'Sam Support' },
      });
      expect(t.db.eventsOf(id).at(-1)).toMatchObject({
        fromStatus: 'waiting',
        toStatus: 'active',
        actorType: 'agent',
        actorId: 'agent-sam',
      });
    });

    it.each([sam, kim])(
      'answers 409 "Already taken" afterwards',
      async (who) => {
        const id = await t.customerRequest();
        await act(id, 'claim', sam);

        const res = await act(id, 'claim', who);

        expect(res.status).toBe(409);
        expect(res.body.message).toBe('Already taken');
        expect(t.db.conversation(id).assignedAgentId).toBe('agent-sam');
        expect(t.db.eventsOf(id)).toHaveLength(2);
      },
    );

    it('gives two agents at the same time one request once', async () => {
      const id = await t.customerRequest();

      const answers = await Promise.all([
        act(id, 'claim', sam),
        act(id, 'claim', kim),
      ]);

      expect(answers.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(t.db.eventsOf(id)).toHaveLength(2);
    });
  });

  describe('only the agent who has a request', () => {
    let id: number;

    beforeEach(async () => {
      id = await t.customerRequest();
      await act(id, 'claim', sam);
    });

    it.each(['release', 'resolve', 'messages'] as const)(
      'may %s it',
      async (action) => {
        const refused = await act(id, action, kim);

        expect(refused.status).toBe(409);
        expect(refused.body.message).toBe(
          'This request is not assigned to you.',
        );
        expect(t.db.conversation(id)).toMatchObject({
          status: 'active',
          assignedAgentId: 'agent-sam',
        });
        expect(t.db.messagesOf(id)).toHaveLength(1);
        expect(t.db.eventsOf(id)).toHaveLength(2);

        expect((await act(id, action, sam)).status).toBeLessThan(300);
      },
    );

    it('replies to it', async () => {
      t.clock.advance(MINUTE);

      const res = await act(id, 'messages', sam, { message: ' On it. ' });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        message: {
          id: 2,
          senderType: 'agent',
          senderName: 'Sam Support',
          body: 'On it.',
          createdAt: '2026-12-01T09:01:00.000Z',
          attachments: [],
        },
        conversation: expect.objectContaining({
          status: 'active',
          lastMessageAt: '2026-12-01T09:01:00.000Z',
        }),
      });
      expect(t.db.messagesOf(id)[1]).toMatchObject({
        senderId: 'agent-sam',
      });
    });

    it.each([
      ['empty', { message: ' ' }],
      ['too long', { message: 'a'.repeat(2001) }],
      ['sent as someone else', { message: 'hi', senderId: 'agent-kim' }],
    ])('cannot send a reply that is %s', async (_name, body) => {
      expect((await act(id, 'messages', sam, body)).status).toBe(400);
    });

    it('resolves it', async () => {
      const res = await act(id, 'resolve');

      expect(res.status).toBe(200);
      expect(res.body.conversation).toMatchObject({
        status: 'resolved',
        resolvedAt: '2026-12-01T09:00:00.000Z',
      });
      expect(res.body.assignedAgent.name).toBe('Sam Support');
    });

    it('releases it back to the queue for anyone', async () => {
      const res = await act(id, 'release');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        conversation: { status: 'waiting', claimedAt: null },
        assignedAgent: null,
        isMine: false,
        queuePosition: 1,
        lastHandledBy: 'Sam Support',
      });
      expect((await act(id, 'claim', kim)).status).toBe(200);
    });
  });

  it.each(['release', 'resolve', 'messages'] as const)(
    'cannot %s a request that is not in progress',
    async (action) => {
      const id = await t.customerRequest();

      const res = await act(id, action);

      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This request is not in progress.');
      expect(t.db.conversation(id).status).toBe('waiting');
    },
  );
});
