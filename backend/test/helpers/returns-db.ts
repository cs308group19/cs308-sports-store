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
  productSize: string | null;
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
  /** Left out (undefined) unless the test gives a card; the services treat that like null. */
  cardBrand?: string | null;
  cardLast4?: string | null;
}

export interface ProductRow {
  id: bigint;
  stockQuantity: number;
  popularity: number;
}

/** One size of a product. A product without rows here is a one-size product. */
export interface ProductVariantRow {
  id: bigint;
  productId: bigint;
  size: string;
  stockQuantity: number;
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

export type ReturnStatusValue =
  'requested' | 'received' | 'approved' | 'rejected' | 'refunded';

export interface ReturnRequestRow {
  id: bigint;
  returnNumber: string;
  orderId: bigint;
  userId: string;
  status: ReturnStatusValue;
  reason: string;
  requestedAt: Date;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  updatedAt: Date;
}

export interface ReturnItemRow {
  id: bigint;
  returnRequestId: bigint;
  orderItemId: bigint;
  productId: bigint;
  quantity: number;
  unitPricePaid: string;
  refundAmount: string;
  stockRestored: boolean;
  stockRestoredAt: Date | null;
}

export interface RefundRow {
  id: bigint;
  returnRequestId: bigint;
  orderId: bigint;
  paymentId: bigint | null;
  approvedBy: string;
  amount: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  notifiedAt: Date | null;
  refundedAt: Date;
}

export interface Tables {
  profiles: Profile[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  deliveries: DeliveryRow[];
  payments: PaymentRow[];
  products: ProductRow[];
  productVariants: ProductVariantRow[];
  notifications: NotificationRow[];
  returnRequests: ReturnRequestRow[];
  returnItems: ReturnItemRow[];
  refunds: RefundRow[];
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
    productVariants: [],
    notifications: [],
    returnRequests: [],
    returnItems: [],
    refunds: [],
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
      productSize?: string;
      stock?: number;
      popularity?: number;
    }>;
    taxAmount?: string;
    deliveryFee?: string;
    /** The card on the payment, for the emails. */
    cardBrand?: string | null;
    cardLast4?: string | null;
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
        productSize: item.productSize ?? null,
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
      ...(options.cardBrand === undefined
        ? {}
        : { cardBrand: options.cardBrand }),
      ...(options.cardLast4 === undefined
        ? {}
        : { cardLast4: options.cardLast4 }),
    });
    return { order, items };
  }

  const money = (value: unknown) => Number(value).toFixed(2);

  /** A return request with the related rows the list routes select (the select itself is ignored). */
  function withRelations(row: ReturnRequestRow) {
    const order = tables.orders.find(({ id }) => id === row.orderId)!;
    const refund = tables.refunds.find(
      ({ returnRequestId }) => returnRequestId === row.id,
    );
    const profile = (id: string | null) =>
      tables.profiles.find((person) => person.id === id) ?? null;
    return {
      ...row,
      order: {
        orderNumber: order.orderNumber,
        createdAt: order.createdAt,
        status: order.status,
      },
      user: profile(row.userId),
      resolver: profile(row.resolvedBy),
      items: tables.returnItems
        .filter(({ returnRequestId }) => returnRequestId === row.id)
        .sort(byId)
        .map((item) => ({
          ...item,
          orderItem: {
            productName: tables.orderItems.find(
              ({ id }) => id === item.orderItemId,
            )!.productName,
          },
        })),
      refund: refund
        ? { ...refund, approver: profile(refund.approvedBy) }
        : null,
    };
  }

  const newestFirst = (a: ReturnRequestRow, b: ReturnRequestRow) =>
    b.requestedAt.getTime() - a.requestedAt.getTime() || -byId(a, b);

  const tx = {
    $queryRaw: vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('FROM public.orders') && sql.includes('FOR UPDATE')) {
        const orderId = values[0] as bigint;
        locks.push(orderId);
        const order = tables.orders.find((row) => row.id === orderId);
        return Promise.resolve(order ? [{ status: order.status }] : []);
      }
      if (
        sql.includes('FROM public.products') &&
        sql.includes('FOR NO KEY UPDATE')
      ) {
        return Promise.resolve(
          tables.products
            .filter((row) => row.id === values[0])
            .map(({ id }) => ({ id })),
        );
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
    productVariant: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.productVariants.filter((row) => matches(row, where)),
        ),
      ),
      update: vi.fn(
        ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: { stockQuantity: { increment: number } };
        }) => {
          const variant = tables.productVariants.find(
            ({ id }) => id === where.id,
          )!;
          const units = data.stockQuantity.increment;
          variant.stockQuantity += units;
          // The database trigger keeps the product total equal to the sum of its sizes.
          tables.products.find(
            ({ id }) => id === variant.productId,
          )!.stockQuantity += units;
          return Promise.resolve(variant);
        },
      ),
    },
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
    returnRequest: {
      create: vi.fn(
        ({
          data,
        }: {
          data: Omit<
            ReturnRequestRow,
            'id' | 'resolvedBy' | 'resolvedAt' | 'updatedAt'
          > & {
            items: {
              create: Array<
                Omit<
                  ReturnItemRow,
                  'id' | 'returnRequestId' | 'stockRestored' | 'stockRestoredAt'
                > & { unitPricePaid: unknown; refundAmount: unknown }
              >;
            };
          };
        }) => {
          const { items, ...request } = data;
          if (
            tables.returnRequests.some(
              (row) => row.returnNumber === request.returnNumber,
            )
          ) {
            return Promise.reject(new Error('Unique return number'));
          }
          const row: ReturnRequestRow = {
            ...request,
            id: newId(),
            resolvedBy: null,
            resolvedAt: null,
            updatedAt: request.requestedAt,
          };
          tables.returnRequests.push(row);
          for (const item of items.create) {
            tables.returnItems.push({
              ...item,
              id: newId(),
              returnRequestId: row.id,
              unitPricePaid: money(item.unitPricePaid),
              refundAmount: money(item.refundAmount),
              stockRestored: false,
              stockRestoredAt: null,
            });
          }
          return Promise.resolve(row);
        },
      ),
      findUnique: vi.fn(({ where }: { where: { id: bigint } }) => {
        const row = tables.returnRequests.find(({ id }) => id === where.id);
        return Promise.resolve(row ? withRelations(row) : null);
      }),
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.returnRequests
            .filter((row) => matches(row, where))
            .sort(newestFirst)
            .map(withRelations),
        ),
      ),
      updateMany: vi.fn(
        ({
          where,
          data,
        }: {
          where: Where;
          data: Partial<ReturnRequestRow>;
        }) => {
          const hit = tables.returnRequests.filter((row) =>
            matches(row, where),
          );
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
    returnItem: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.returnItems
            .filter((row) => matches(row, where))
            .sort(byId)
            // The order line's size, which approve() passes on to the stock step.
            .map((item) => ({
              ...item,
              orderItem: {
                variantId:
                  tables.orderItems.find(({ id }) => id === item.orderItemId)
                    ?.variantId ?? null,
              },
            })),
        ),
      ),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<ReturnItemRow> }) => {
          const hit = tables.returnItems.filter((row) => matches(row, where));
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
    refund: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.refunds.filter((row) => matches(row, where)).sort(byId),
        ),
      ),
      create: vi.fn(
        ({
          data,
        }: {
          data: Omit<RefundRow, 'id' | 'status' | 'notifiedAt' | 'amount'> & {
            amount: unknown;
          };
        }) => {
          if (
            tables.refunds.some(
              (row) => row.returnRequestId === data.returnRequestId,
            )
          ) {
            return Promise.reject(new Error('Unique refund per return'));
          }
          const row: RefundRow = {
            ...data,
            amount: money(data.amount),
            id: newId(),
            status: 'succeeded',
            notifiedAt: null,
          };
          tables.refunds.push(row);
          return Promise.resolve(row);
        },
      ),
      updateMany: vi.fn(
        ({ where, data }: { where: Where; data: Partial<RefundRow> }) => {
          const hit = tables.refunds.filter((row) => matches(row, where));
          for (const row of hit) Object.assign(row, data);
          return Promise.resolve({ count: hit.length });
        },
      ),
    },
    notification: {
      findMany: vi.fn(({ where }: { where?: Where } = {}) =>
        Promise.resolve(
          tables.notifications.filter((row) => matches(row, where)).sort(byId),
        ),
      ),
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
