/**
 * SCRUM-47 and SCRUM-49. A small in-memory stand-in for the `profiles` and support tables, with
 * the Prisma calls the support services make. It applies the filters, ordering, selects and
 * relations they send, and refuses an operator it does not know rather than ignoring it.
 *
 * Transactions run one at a time and are rolled back when they throw. That is stricter than
 * PostgreSQL, so races are tested against a real database in `database.integration.mjs`.
 */
type Row = Record<string, any>;

const TABLES = [
  'profiles',
  'conversations',
  'messages',
  'events',
  'guestTokens',
  'attachments',
] as const;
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
  guestTokens: {
    table: 'guestTokens',
    many: true,
    local: 'id',
    foreign: 'conversationId',
  },
  attachments: {
    table: 'attachments',
    many: true,
    local: 'id',
    foreign: 'messageId',
  },
  message: {
    table: 'messages',
    many: false,
    local: 'messageId',
    foreign: 'id',
  },
  conversation: {
    table: 'conversations',
    many: false,
    local: 'conversationId',
    foreign: 'id',
  },
  supportEvents: {
    table: 'events',
    many: true,
    local: 'id',
    foreign: 'actorId',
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
    agentReplyEmailedAt: null,
  },
  messages: { senderId: null },
  events: { fromStatus: null, actorId: null, note: null },
  guestTokens: {},
  attachments: {},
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
  const insensitive = filter.mode === 'insensitive';
  return Object.entries(filter).every(([operator, expected]: [string, any]) => {
    if (operator === 'mode') return true;
    if (operator === 'in') return expected.includes(value);
    if (operator === 'not') return value !== expected;
    if (operator === 'lte')
      return value !== null && compare(value, expected) <= 0;
    if (operator === 'lt')
      return value !== null && compare(value, expected) < 0;
    if (operator === 'gt')
      return value !== null && compare(value, expected) > 0;
    if (operator === 'gte')
      return value !== null && compare(value, expected) >= 0;
    if (operator === 'contains') {
      // Like ILIKE with an escaped pattern: a backslash makes the next character literal.
      const text = String(expected).replace(/\\(.)/g, '$1');
      if (value === null) return false;
      return insensitive
        ? value.toLowerCase().includes(text.toLowerCase())
        : value.includes(text);
    }
    throw new Error(`The fake database does not know "${operator}"`);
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

  const related = (row: Row, name: string) => {
    const relation = RELATIONS[name];
    return data[relation.table].filter(
      (other) => other[relation.foreign] === row[relation.local],
    );
  };

  function matches(row: Row, where: Row = {}): boolean {
    return Object.entries(where).every(([key, filter]) => {
      if (filter === undefined) return true;
      if (key === 'AND') {
        return [filter].flat().every((part: Row) => matches(row, part));
      }
      if (key === 'OR') {
        return filter.some((part: Row) => matches(row, part));
      }
      const relation = RELATIONS[key];
      if (relation) {
        const others = related(row, key);
        if (relation.many) {
          if (!('some' in filter)) {
            throw new Error(`The fake database needs "some" for "${key}"`);
          }
          return others.some((other) => matches(other, filter.some));
        }
        return others.length > 0 && matches(others[0], filter.is ?? filter);
      }
      if (!(key in row)) {
        throw new Error(`The fake database has no column "${key}"`);
      }
      return matchesField(row[key], filter);
    });
  }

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
        const others = related(row, key);
        if (!relation.many) {
          return [key, others[0] ? project(others[0], option.select) : null];
        }
        const list = ordered(
          others.filter((other) => matches(other, option.where)),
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

  /** Adds a row, and the rows of any nested `{ relation: { create: [...] } }`. */
  function insert(table: Table, values: Row): Row {
    const columns: Row = {};
    const nested: [string, Row][] = [];
    for (const [key, value] of Object.entries(values)) {
      if (RELATIONS[key]) nested.push([key, value as Row]);
      else columns[key] = value;
    }
    const row: Row = {
      ...DEFAULTS[table],
      createdAt: new Date(),
      ...columns,
      id: nextId[table]++,
    };
    data[table].push(row);
    for (const [name, value] of nested) {
      const relation = RELATIONS[name];
      if (!relation.many || !value.create) {
        throw new Error(`The fake database cannot write "${name}" like this`);
      }
      for (const child of [value.create].flat() as Row[]) {
        insert(relation.table, {
          ...child,
          [relation.foreign]: row[relation.local],
        });
      }
    }
    return row;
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
      findMany: async (args: Row = {}) => {
        const from = args.skip ?? 0;
        return find(args)
          .slice(from, args.take === undefined ? undefined : from + args.take)
          .map((row) => project(row, args.select));
      },
      count: async (args: Row = {}) => find(args).length,
      deleteMany: async ({ where }: Row = {}) => {
        const gone = new Set(find({ where }));
        data[table] = data[table].filter((row) => !gone.has(row));
        return { count: gone.size };
      },
      create: async ({ data: values, select }: Row) =>
        project(insert(table, values), select),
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
    supportGuestToken: model('guestTokens'),
    supportAttachment: model('attachments'),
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
    attachmentsOf(id: number | string): Row[] {
      const messages = new Set(
        data.messages
          .filter((row) => row.conversationId === BigInt(id))
          .map((row) => row.id),
      );
      return data.attachments.filter((row) => messages.has(row.messageId));
    },
    tokensOf(id: number | string): Row[] {
      return data.guestTokens.filter(
        (row) => row.conversationId === BigInt(id),
      );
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
  return {
    profiles: [],
    conversations: [],
    messages: [],
    events: [],
    guestTokens: [],
    attachments: [],
  };
}

function firstIds(): Record<Table, bigint> {
  return {
    profiles: 1n,
    conversations: 1n,
    messages: 1n,
    events: 1n,
    guestTokens: 1n,
    attachments: 1n,
  };
}
