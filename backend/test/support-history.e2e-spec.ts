import { createSupportApp, DAY, MINUTE } from './helpers/support-app.js';

// Set before AppModule reads the configuration, so a developer's .env cannot change the hours.
vi.hoisted(() => {
  Object.assign(process.env, {
    SUPPORT_SCHEDULE: '1-5 09:00-18:00',
    SUPPORT_TIMEZONE: 'Europe/Istanbul',
  });
});

type App = Awaited<ReturnType<typeof createSupportApp>>;
type Status = 'waiting' | 'active' | 'resolved' | 'closed';

const UMA = '11111111-1111-4111-8111-111111111111';
const VIC = '22222222-2222-4222-8222-222222222222';

/**
 * SCRUM-116. The agents' history through the real guards, pipes and routing, against an
 * in-memory database, and every status change the API allows or refuses.
 */
describe('Support history (e2e)', () => {
  let t: App;
  const uma = { user: UMA };
  const vic = { user: VIC };
  const jamie = { user: 'customer-a' };

  beforeEach(async () => {
    t = await createSupportApp();
    t.db.addProfile(UMA, 'support_agent', 'Uma Agent');
    t.db.addProfile(VIC, 'support_agent', 'Vic Agent');
  });

  afterEach(async () => {
    await t.close();
  });

  const history = (query = '', who: object = uma) =>
    t.call('get', `staff/support/conversations${query}`, who);
  const ids = async (query = '') => {
    const res = await history(query);
    expect(res.status).toBe(200);
    return res.body.conversations.map((row: any) => row.id);
  };
  const staff = (
    id: number,
    action: string,
    who: object = uma,
    body?: object,
  ) => t.call('post', `staff/support/conversations/${id}/${action}`, who, body);
  const close = (id: number, who: object = jamie) =>
    t.call('post', `support/conversations/${id}/close`, who);

  describe('who may read it', () => {
    it.each(['staff/support/conversations', 'staff/support/agents'])(
      'GET %s answers 403 to everyone but support agents',
      async (path) => {
        await t.customerRequest();
        for (const user of ['customer-a', 'product', 'sales']) {
          const res = await t.call('get', path, { user });
          expect(res.status).toBe(403);
          expect(JSON.stringify(res.body)).not.toContain('Where is my order');
        }
        expect((await t.call('get', path, {})).status).toBe(401);
        const { token } = await t.guestRequest();
        expect((await t.call('get', path, { token })).status).toBe(401);
        expect((await t.call('get', path, uma)).status).toBe(200);
      },
    );
  });

  describe('GET /api/staff/support/conversations', () => {
    it('lists every request, newest first, with who asked and who handled it', async () => {
      const guest = await t.guestRequest('Racket is broken');
      await staff(guest.id, 'claim');
      await staff(guest.id, 'release');
      t.clock.advance(MINUTE);
      const customer = await t.customerRequest();
      await close(customer);

      const res = await history();

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.body).toEqual({
        total: 2,
        page: 1,
        pageSize: 25,
        conversations: [
          {
            id: customer,
            status: 'closed',
            customerType: 'customer',
            customerName: 'Jamie Rivera',
            customerEmail: 'customer-a@example.com',
            preview: 'Where is my order?',
            agentName: null,
            createdAt: '2026-12-01T09:01:00.000Z',
            lastMessageAt: '2026-12-01T09:01:00.000Z',
          },
          {
            id: guest.id,
            status: 'waiting',
            customerType: 'guest',
            customerName: 'Gus Guest',
            customerEmail: 'gus@example.com',
            preview: 'Racket is broken',
            // Released, so nobody has it; Uma had it last.
            agentName: 'Uma Agent',
            createdAt: '2026-12-01T09:00:00.000Z',
            lastMessageAt: '2026-12-01T09:00:00.000Z',
          },
        ],
      });
      expect(JSON.stringify(res.body)).not.toContain('guestToken');
    });

    it('closes what is due before listing', async () => {
      const id = await t.customerRequest();
      await staff(id, 'claim');
      await staff(id, 'resolve');
      t.clock.advance(7 * DAY);

      expect(await ids('?status=resolved')).toEqual([]);
      expect(await ids('?status=closed')).toEqual([id]);
      expect(t.db.eventsOf(id).at(-1)).toMatchObject({ actorType: 'system' });
    });

    it('filters by status', async () => {
      const waiting = await t.customerRequest('customer-a');
      const active = await t.customerRequest('customer-b');
      await staff(active, 'claim');

      expect(await ids('?status=waiting')).toEqual([waiting]);
      expect(await ids('?status=active')).toEqual([active]);
      expect(await ids('?status=resolved')).toEqual([]);
      expect(await ids('?status=')).toHaveLength(2);
    });

    it('filters by the days it was created, in the support time zone', async () => {
      // 23:30 on 1 December in Istanbul is still 1 December, although 20:30 UTC.
      t.clock.set('2026-12-01T20:30:00.000Z');
      const late = await t.customerRequest('customer-a');
      // 00:30 on 2 December in Istanbul.
      t.clock.set('2026-12-01T21:30:00.000Z');
      const early = await t.customerRequest('customer-b');

      expect(await ids('?from=2026-12-01&to=2026-12-01')).toEqual([late]);
      expect(await ids('?from=2026-12-02')).toEqual([early]);
      expect(await ids('?to=2026-12-01')).toEqual([late]);
      expect(await ids('?from=2026-12-01&to=2026-12-02')).toEqual([
        early,
        late,
      ]);
      expect(await ids('?from=2026-12-03')).toEqual([]);
    });

    it('filters by anyone who handled the request, even after it moved on', async () => {
      const first = await t.customerRequest('customer-a');
      await staff(first, 'claim', uma);
      await staff(first, 'release', uma);
      await staff(first, 'claim', vic);
      const second = await t.customerRequest('customer-b');
      await staff(second, 'claim', vic);
      await t.guestRequest('nobody has this');

      expect(await ids(`?agentId=${UMA}`)).toEqual([first]);
      expect(await ids(`?agentId=${VIC}`)).toEqual([second, first]);
      expect(
        await ids('?agentId=33333333-3333-4333-8333-333333333333'),
      ).toEqual([]);
    });

    it.each([
      ['a customer name', 'jamie', 'customer'],
      ['part of a name', 'IVER', 'customer'],
      ['a customer email', 'customer-a@', 'customer'],
      ['a guest name', 'gus g', 'guest'],
      ['a guest email', 'GUS@EXAMPLE', 'guest'],
    ])('searches %s', async (_name, q, who) => {
      const customer = await t.customerRequest();
      const guest = await t.guestRequest();

      expect(await ids(`?q=${encodeURIComponent(q)}`)).toEqual([
        who === 'customer' ? customer : guest.id,
      ]);
    });

    it.each(['%', '_', '\\', 'order', 'racket'])(
      'finds nothing for %j: it is plain text, and messages are not searched',
      async (q) => {
        await t.customerRequest();
        await t.guestRequest();

        expect(await ids(`?q=${encodeURIComponent(q)}`)).toEqual([]);
      },
    );

    it('needs every filter to match', async () => {
      const mine = await t.customerRequest('customer-a');
      await staff(mine, 'claim', uma);
      await t.customerRequest('customer-b');

      expect(
        await ids(
          `?status=active&agentId=${UMA}&q=jamie&from=2026-12-01&to=2026-12-01&page=1`,
        ),
      ).toEqual([mine]);
      expect(await ids(`?status=waiting&q=jamie`)).toEqual([]);
    });

    it('shows 25 a page', async () => {
      const made: number[] = [];
      for (let i = 0; i < 27; i++) {
        t.clock.advance(MINUTE);
        const id = await t.customerRequest();
        made.unshift(id);
        await close(id);
      }

      const one = await history();
      const two = await history('?page=2');
      const three = await history('?page=3');

      expect(one.body.conversations.map((row: any) => row.id)).toEqual(
        made.slice(0, 25),
      );
      expect(two.body.conversations.map((row: any) => row.id)).toEqual(
        made.slice(25),
      );
      expect(two.body).toMatchObject({ total: 27, page: 2, pageSize: 25 });
      expect(three.body.conversations).toEqual([]);
    });

    it.each([
      'status=open',
      'status=waiting&status=closed',
      'from=2026-13-01',
      'from=2026-02-30',
      'to=yesterday',
      'from=2026-12-02&to=2026-12-01',
      'agentId=agent-sam',
      `q=${'a'.repeat(101)}`,
      'q=a%00b',
      'page=0',
      'page=1.5',
      'page=x',
      'page=100001',
      'sort=oldest',
    ])('refuses ?%s', async (query) => {
      expect((await history(`?${query}`)).status).toBe(400);
    });
  });

  describe('GET /api/staff/support/agents', () => {
    it('lists the agents, and whoever handled a request before', async () => {
      const id = await t.customerRequest();
      await staff(id, 'claim', vic);
      t.db.data.profiles.find((row) => row.id === VIC)!.role = 'customer';

      const res = await t.call('get', 'staff/support/agents', uma);

      expect(res.body).toEqual([
        { id: 'agent-kim', name: 'Kim Helper' },
        { id: 'agent-sam', name: 'Sam Support' },
        { id: UMA, name: 'Uma Agent' },
        { id: VIC, name: 'Vic Agent' },
      ]);
    });
  });

  describe('every status change through the API', () => {
    /** A request of Jamie's in this status; Uma has handled it when someone must have. */
    async function inStatus(status: Status) {
      const id = await t.customerRequest();
      if (status === 'active' || status === 'resolved') {
        expect((await staff(id, 'claim')).status).toBe(200);
      }
      if (status === 'resolved') {
        expect((await staff(id, 'resolve')).status).toBe(200);
      }
      if (status === 'closed') expect((await close(id)).status).toBe(200);
      return id;
    }

    const actions = {
      'an agent claims': (id: number) => staff(id, 'claim', vic),
      'its agent releases': (id: number) => staff(id, 'release', uma),
      'another agent releases': (id: number) => staff(id, 'release', vic),
      'its agent resolves': (id: number) => staff(id, 'resolve', uma),
      'another agent resolves': (id: number) => staff(id, 'resolve', vic),
      'its agent replies': (id: number) =>
        staff(id, 'messages', uma, { message: 'hi' }),
      'another agent replies': (id: number) =>
        staff(id, 'messages', vic, { message: 'hi' }),
      'the customer replies': (id: number) =>
        t.call('post', `support/conversations/${id}/messages`, jamie, {
          message: 'hi',
        }),
      'the customer closes': (id: number) => close(id),
    };
    type Action = keyof typeof actions;

    /** What is allowed: the status afterwards. Everything else is refused with 409. */
    const allowed: Record<Status, Partial<Record<Action, Status>>> = {
      waiting: {
        'an agent claims': 'active',
        'the customer replies': 'waiting',
        'the customer closes': 'closed',
      },
      active: {
        'its agent releases': 'waiting',
        'its agent resolves': 'resolved',
        'its agent replies': 'active',
        'the customer replies': 'active',
        'the customer closes': 'closed',
      },
      resolved: {
        'the customer replies': 'waiting',
        'the customer closes': 'closed',
      },
      closed: {},
    };

    const cases = (Object.keys(allowed) as Status[]).flatMap((status) =>
      (Object.keys(actions) as Action[]).map(
        (action) =>
          [status, action, allowed[status][action] ?? 'refused'] as const,
      ),
    );

    it.each(cases)('%s, %s: %s', async (status, action, outcome) => {
      const id = await inStatus(status);
      const events = t.db.eventsOf(id).length;
      const messages = t.db.messagesOf(id).length;

      const res = await actions[action](id);

      if (outcome === 'refused') {
        expect(res.status).toBe(409);
        expect(t.db.conversation(id).status).toBe(status);
        expect(t.db.eventsOf(id)).toHaveLength(events);
        expect(t.db.messagesOf(id)).toHaveLength(messages);
        return;
      }
      expect([200, 201]).toContain(res.status);
      expect(t.db.conversation(id).status).toBe(outcome);
      // One event for a change of status, none for a message that changes nothing.
      expect(t.db.eventsOf(id)).toHaveLength(
        events + (outcome === status ? 0 : 1),
      );
    });
  });
});
