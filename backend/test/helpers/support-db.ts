/**
 * SCRUM-47 and SCRUM-49. A small in-memory stand-in for the `profiles` and support tables, with
 * the Prisma calls the support services make. It applies the filters, ordering, selects and
 * relations they send, and refuses an operator it does not know rather than ignoring it.
 *
 * Transactions run one at a time and are rolled back when they throw. That is stricter than
 * PostgreSQL, so races are tested against a real database in `database.integration.mjs`.
 */
type Row = Record<string, any>;

const TABLES = ['profiles', 'conversations', 'messages', 'events'] as const;
type Table = (typeof TABLES)[number];

/** Relation name → the table it reads and how it joins. */
const RELATIONS: Record<
  string,
  { table: Table; many: boolean; local: string; foreign: string }
> = {
  customer: {
    table: 'profiles',
    many: false,
    local: 'customerId',
    foreign: 'id',
  },
  assignedAgent: {
    table: 'profiles',
    many: false,
    local: 'assignedAgentId',
    foreign: 'id',
  },
  sender: {
    table: 'profiles',
    many: false,
    local: 'senderId',
    foreign: 'id',
  },
  actor: { table: 'profiles', many: false, local: 'actorId', foreign: 'id' },
  messages: {
    table: 'messages',
    many: true,
    local: 'id',
    foreign: 'conversationId',
  },
  events: {
    table: 'events',
    many: true,
    local: 'id',
    foreign: 'conversationId',
  },
};

const DEFAULTS: Record<Table, Row> = {
  profiles: {},
  conversations: {
    customerId: null,
    guestToken: null,
    guestName: null,
    guestEmail: null,
    assignedAgentId: null,
    subject: null,
    status: 'waiting',
    claimedAt: null,
    closedAt: null,
    resolvedAt: null,
  },
  messages: { senderId: null },
  events: { fromStatus: null, actorId: null, note: null },
};

const compare = (a: any, b: any) =>
  a instanceof Date
    ? a.getTime() - (b as Date).getTime()
    : a < b
      ? -1
      : a > b
        ? 1
        : 0;

function matchesField(value: any, filter: any): boolean {
  if (filter === null || typeof filter !== 'object' || filter instanceof Date) {
    return value === filter;
  }
  return Object.entries(filter).every(([operator, expected]: [string, any]) => {
    if (operator === 'in') return expected.includes(value);
    if (operator === 'not') return value !== expected;
    if (operator === 'lte')
      return value !== null && compare(value, expected) <= 0;
    if (operator === 'gt')
      return value !== null && compare(value, expected) > 0;
    throw new Error(`The fake database does not know "${operator}"`);
  });
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, filter]) => {
    if (filter === undefined) return true;
    if (key === 'AND') return filter.every((part: Row) => matches(row, part));
    if (!(key in row)) {
      throw new Error(`The fake database has no column "${key}"`);
    }
    return matchesField(row[key], filter);
  });
}

function ordered(rows: Row[], orderBy: Row | Row[] = []): Row[] {
  const keys = [orderBy].flat().flatMap((entry) => Object.entries(entry));
  return [...rows].sort((a, b) => {
    for (const [key, direction] of keys) {
      const result = compare(a[key], b[key]);
      if (result !== 0) return direction === 'desc' ? -result : result;
    }
    return 0;
  });
}

export function createSupportDb() {
  let data: Record<Table, Row[]> = emptyData();
  let nextId: Record<Table, bigint> = firstIds();
  let queue: Promise<unknown> = Promise.resolve();

  function project(row: Row, select?: Row): Row {
    if (!select) return { ...row };
    return Object.fromEntries(
      Object.entries(select).map(([key, option]) => {
        const relation = RELATIONS[key];
        if (!relation) {
          if (!(key in row)) {
            throw new Error(`The fake database has no column "${key}"`);
          }
          return [key, row[key]];
        }
        const related = data[relation.table].filter(
          (other) => other[relation.foreign] === row[relation.local],
        );
        if (!relation.many) {
          return [key, related[0] ? project(related[0], option.select) : null];
        }
        const list = ordered(
          related.filter((other) => matches(other, option.where)),
          option.orderBy,
        );
        return [
          key,
          list
            .slice(0, option.take)
            .map((other) => project(other, option.select)),
        ];
      }),
    );
  }

  function model(table: Table) {
    const find = (args: Row) =>
      ordered(
        data[table].filter((row) => matches(row, args.where)),
        args.orderBy,
      );
    return {
      findUnique: async (args: Row) => {
        const row = find(args)[0];
        return row ? project(row, args.select) : null;
      },
      findFirst: async (args: Row) => {
        const row = find(args)[0];
        return row ? project(row, args.select) : null;
      },
      findMany: async (args: Row = {}) =>
        find(args).map((row) => project(row, args.select)),
      create: async ({ data: values, select }: Row) => {
        const row: Row = {
          ...DEFAULTS[table],
          createdAt: new Date(),
          ...values,
          id: nextId[table]++,
        };
        data[table].push(row);
        return project(row, select);
      },
      updateMany: async ({ where, data: values }: Row) => {
        const rows = data[table].filter((row) => matches(row, where));
        for (const row of rows) Object.assign(row, values);
        return { count: rows.length };
      },
    };
  }

  const tables = {
    profile: model('profiles'),
    supportConversation: model('conversations'),
    supportMessage: model('messages'),
    supportConversationEvent: model('events'),
    /** The profile row lock. Transactions already run one at a time here. */
    $queryRaw: async () => [],
  };

  const client = {
    ...tables,
    $transaction<T>(work: (tx: typeof tables) => Promise<T>): Promise<T> {
      const run = queue.then(async () => {
        const saved = structuredClone(data);
        try {
          return await work(tables);
        } catch (error) {
          data = saved;
          throw error;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  return {
    client,
    /** The stored rows, to check what was written. */
    get data() {
      return data;
    },
    addProfile(id: string, role: string, fullName: string) {
      data.profiles.push({
        id,
        role,
        fullName,
        email: `${id}@example.com`,
      });
    },
    conversation(id: number | string): Row {
      return data.conversations.find((row) => row.id === BigInt(id))!;
    },
    messagesOf(id: number | string): Row[] {
      return data.messages.filter((row) => row.conversationId === BigInt(id));
    },
    eventsOf(id: number | string): Row[] {
      return data.events.filter((row) => row.conversationId === BigInt(id));
    },
    reset() {
      data = emptyData();
      nextId = firstIds();
      queue = Promise.resolve();
    },
  };
}

function emptyData(): Record<Table, Row[]> {
  return { profiles: [], conversations: [], messages: [], events: [] };
}

function firstIds(): Record<Table, bigint> {
  return { profiles: 1n, conversations: 1n, messages: 1n, events: 1n };
}
