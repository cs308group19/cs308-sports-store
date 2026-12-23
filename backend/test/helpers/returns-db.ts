import { vi } from 'vitest';
import type { Profile } from '../../src/generated/prisma/client.js';
import { makeProfile } from './profile.js';

/**
 * SCRUM-44, SCRUM-45 and SCRUM-46. A small in-memory stand-in for the tables an order cancel, a
 * return request and a refund touch, with just the Prisma calls those services make. A transaction
 * that throws is rolled back, like in PostgreSQL, so a test can check that a refused change wrote
 * nothing. The real SQL (row locks, constraints, time zones) is covered by
 * backend/test/database.integration.mjs.
 */
export type OrderStatusValue =
  'processing' | 'in_transit' | 'delivered' | 'cancelled';

export interface OrderRow {
  id: bigint;
  orderNumber: string;
  userId: string;
  status: OrderStatusValue;
  subtotal: string;
  deliveryFee: string | null;
  taxAmount: string;
  totalAmount: string;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemRow {
  id: bigint;
  orderId: bigint;
  productId: bigint;
  /** The size bought; null for a product without sizes. */
  variantId: bigint | null;
  productName: string;
  quantity: number;
  unitPricePaid: string;
  lineTotal: string;
}

export interface DeliveryRow {
  id: bigint;
  orderId: bigint;
  orderItemId: bigint;
  status: OrderStatusValue;
  updatedAt: Date;
}

export interface PaymentRow {
  id: bigint;
  orderId: bigint;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  amount: string;
}

export interface ProductRow {
  id: bigint;
  stockQuantity: number;
  popularity: number;
}

export interface NotificationRow {
  id: bigint;
  userId: string;
  type: string;
  title: string;
  body: string;
  orderId: bigint | null;
  emailedAt: Date | null;
  createdAt: Date;
}

export interface Tables {
  profiles: Profile[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  deliveries: DeliveryRow[];
  payments: PaymentRow[];
  products: ProductRow[];
  notifications: NotificationRow[];
}

type Where = Record<string, unknown>;

/** Equality, `{ in: [...] }` and `{ not: value }` on plain columns: what the services use. */
function matches(row: object, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = (row as Record<string, unknown>)[key];
    if (condition !== null && typeof condition === 'object') {
      if ('in' in condition) return (condition.in as unknown[]).includes(value);
      if ('not' in condition) return value !== condition.not;
    }
    return value === condition;
  });
}

const byId = (a: { id: bigint }, b: { id: bigint }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function createReturnsDb(
  people: Array<Partial<Profile> & { id: string }> = [],
) {
  let tables: Tables = {
    profiles: people.map((person) => makeProfile(person)),
    orders: [],
    orderItems: [],
    deliveries: [],
    payments: [],
    products: [],
    notifications: [],
  };
  let nextId = 1n;
  const newId = () => nextId++;
  /** Every order row locked with SELECT ... FOR UPDATE, in order. */
  const locks: bigint[] = [];
  let inTransaction = false;

  /** An order with one delivery row and one stock row per item, paid by card. */
  function addOrder(options: {
    userId: string;
    status?: OrderStatusValue;
    deliveryStatuses?: OrderStatusValue[];
    createdAt?: Date;
    items: Array<{
      productId: bigint;
      variantId?: bigint | null;
      quantity: number;
      unitPricePaid: string;
      productName?: string;
      stock?: number;
      popularity?: number;
    }>;
    taxAmount?: string;
    deliveryFee?: string;
  }) {
    const id = newId();
    const subtotalCents = options.items.reduce(
      (sum, item) =>
        sum + Math.round(Number(item.unitPricePaid) * 100) * item.quantity,
      0,
    );
    const taxCents =
      options.taxAmount === undefined
        ? Math.round((subtotalCents * 8) / 100)
        : Math.round(Number(options.taxAmount) * 100);
    const feeCents =
      options.deliveryFee === undefined
        ? subtotalCents < 7500
          ? 800
          : 0
        : Math.round(Number(options.deliveryFee) * 100);
    const createdAt = options.createdAt ?? new Date('2026-12-01T09:00:00Z');
    const order: OrderRow = {
      id,
      orderNumber: `RLY-TEST${id}`,
      userId: options.userId,
      status: options.status ?? 'processing',
      subtotal: (subtotalCents / 100).toFixed(2),
      deliveryFee: (feeCents / 100).toFixed(2),
      taxAmount: (taxCents / 100).toFixed(2),
      totalAmount: ((subtotalCents + taxCents + feeCents) / 100).toFixed(2),
      cancelledAt: null,
      createdAt,
      updatedAt: createdAt,
    };
    tables.orders.push(order);
    const items = options.items.map((item, index) => {
      const row: OrderItemRow = {
        id: newId(),
        orderId: id,
        productId: item.productId,
        variantId: item.variantId ?? null,
        productName: item.productName ?? `Product ${item.productId}`,
        quantity: item.quantity,
        unitPricePaid: item.unitPricePaid,
        lineTotal: (
          (Math.round(Number(item.unitPricePaid) * 100) * item.quantity) /
          100
        ).toFixed(2),
      };
      tables.orderItems.push(row);
      tables.deliveries.push({
        id: newId(),
        orderId: id,
        orderItemId: row.id,
        status: options.deliveryStatuses?.[index] ?? order.status,
        updatedAt: createdAt,
      });
      if (!tables.products.some((product) => product.id === item.productId)) {
        tables.products.push({
          id: item.productId,
          stockQuantity: item.stock ?? 5,
          popularity: item.popularity ?? item.quantity,
        });
      }
      return row;
    });
    tables.payments.push({
      id: newId(),
      orderId: id,
      status: 'succeeded',
      amount: order.totalAmount,
    });
    return { order, items };
  }

  const tx = {
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM public.orders') && sql.includes('FOR UPDATE')) {
        const orderId = values[0] as bigint;
        locks.push(orderId);
        const order = tables.orders.find((row) => row.id === orderId);
        return Promise.resolve(order ? [{ status: order.status }] : []);
      }
      throw new Error(`Unexpected query: ${sql}`);
    }),
    $executeRaw: vi.fn(
      (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        if (sql.includes('UPDATE public.products')) {
          const [quantity, popularityDrop, productId] = values as [
            number,
            number,
            bigint,
          ];
          const product = tables.products.find((row) => row.id === productId);
          if (!product) return Promise.resolve(0);
          product.stockQuantity += quantity;
          product.popularity = Math.max(product.popularity - popularityDrop, 0);
          return Promise.resolve(1);
        }
        throw new Error(`Unexpected statement: ${sql}`);
      },
    ),
    profile: {
      findUnique: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          tables.profiles.find((row) => row.id === where.id) ?? null,
        ),
      ),
      findUniqueOrThrow: vi.fn(({ where }: { where: { id: string } }) => {
        const row = tables.profiles.find((profile) => profile.id === where.id);
        return row
          ? Promise.resolve(row)
          : Promise.reject(new Error('No profile'));
      }),
    },
    order: {
      findUnique: vi.fn(({ where }: { where: { id: bigint } }) =>
        Promise.resolve(
          tables.orders.find((row) => row.id === where.id) ?? null,
        ),
      ),
      update: vi.fn(
        ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Partial<OrderRow>;
        }) => {
          const row = tables.orders.find((order) => order.id === where.id);
          if (!row) return Promise.reject(new Error('No order'));
          Object.assign(row, data);
          return Promise.resolve(row);
        },
      ),
    },
    orderItem: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.orderItems.filter((row) => matches(row, where)).sort(byId),
        ),
      ),
    },
    delivery: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.deliveries.filter((row) => matches(row, where)).sort(byId),
        ),
      ),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<DeliveryRow> }) => {
          const hit = tables.deliveries.filter((row) => matches(row, where));
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
    payment: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.payments.filter((row) => matches(row, where)).sort(byId),
        ),
      ),
      findFirst: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.payments.filter((row) => matches(row, where)).sort(byId)[0] ??
            null,
        ),
      ),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<PaymentRow> }) => {
          const hit = tables.payments.filter((row) => matches(row, where));
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
    notification: {
      create: vi.fn(
        ({
          data,
        }: {
          data: Omit<NotificationRow, 'id' | 'emailedAt' | 'createdAt'>;
        }) => {
          const row: NotificationRow = {
            ...data,
            orderId: data.orderId ?? null,
            id: newId(),
            emailedAt: null,
            createdAt: new Date(),
          };
          tables.notifications.push(row);
          return Promise.resolve(row);
        },
      ),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<NotificationRow> }) => {
          const hit = tables.notifications.filter((row) => matches(row, where));
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
  };

  const prisma = {
    ...tx,
    $transaction: vi.fn(
      async (run: (client: typeof tx) => Promise<unknown>) => {
        const before = structuredClone(tables);
        inTransaction = true;
        try {
          return await run(tx);
        } catch (error) {
          tables = before;
          throw error;
        } finally {
          inTransaction = false;
        }
      },
    ),
    onModuleInit: () => undefined,
    onModuleDestroy: () => undefined,
  };

  return {
    prisma,
    addOrder,
    locks,
    /** The current rows. Read it again after a call: a rollback replaces the tables. */
    get tables() {
      return tables;
    },
    get inTransaction() {
      return inTransaction;
    },
  };
}
