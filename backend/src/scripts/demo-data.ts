import { userOwnerKey } from '../cart/cart.owner.js';
import type { CartViewService } from '../cart/cart.view.js';
import type { CartService } from '../cart/cart.service.js';
import { checkoutTotals } from '../checkout/checkout-totals.js';
import type { CheckoutService } from '../checkout/checkout.service.js';
import type { DeliveriesService } from '../deliveries/deliveries.service.js';
import { OrderStatus } from '../deliveries/delivery.rules.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ReviewsService } from '../reviews/reviews.service.js';
import { UserRole } from '../auth/roles.js';
import type { DemoAccount } from './demo-accounts.js';

/**
 * SCRUM-118. What the progress demo needs to show on a fresh local database, besides the
 * accounts of `seed:demo` and the products of `seed:catalogue`: a customer whose orders are in
 * every delivery status, a product that is sold out, and a comment waiting for approval.
 *
 *   npm run seed:demo && npm run seed:catalogue && npm run seed:demo-data
 *
 * Safe to run again: orders and comments are only made while they are missing.
 */

/** The customer with a history. Jamie stays clean for the live demo flow. */
export const HISTORY_CUSTOMER: DemoAccount = {
  email: 'casey@rally.store',
  password: 'Rally1234',
  fullName: 'Casey Rivers',
  role: UserRole.customer,
  taxId: 'TR-308-77-120',
  homeAddress: '48 Harbour Road, Beşiktaş, Istanbul 34353',
};

export const PRODUCT_MANAGER_EMAIL = 'product@rally.store';

/** The product that is sold out (stock 0). The catalogue has it at 0; this keeps it there. */
export const SOLD_OUT_MODEL = 'AD-FLTR-GRY';

export interface DemoReview {
  /** Which line of the order, from 0. */
  line: number;
  rating: number;
  comment: string;
  /** Approved comments show on the product page; the others wait in the review queue. */
  approved: boolean;
}

export interface DemoOrder {
  /** What the order ends as, which is also what its history page shows. */
  status: 'processing' | 'in_transit' | 'delivered';
  models: readonly string[];
  /** How long ago it was placed. */
  hoursAgo: number;
  reviews?: readonly DemoReview[];
}

export const DEMO_ORDERS: readonly DemoOrder[] = [
  { status: 'processing', models: ['NK-AF1-WHT'], hoursAgo: 2 },
  {
    status: 'in_transit',
    models: ['VN-SLIP-BLK', 'NK-SCK3-MIX'],
    hoursAgo: 72,
  },
  {
    status: 'delivered',
    models: ['PM-SUED-RED', 'GY-GLV-BLK'],
    hoursAgo: 240,
    reviews: [
      {
        line: 0,
        rating: 5,
        comment: 'Great fit and it arrived two days early.',
        approved: true,
      },
      {
        line: 1,
        rating: 4,
        comment: 'The colour is a little darker than in the photo.',
        approved: false,
      },
    ],
  },
];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Orders with made-up dates and comments must never reach the shared project, so this seed
 * only runs against a database on this machine.
 */
export function assertLocalDatabase(url: string | undefined): void {
  let host = '';
  try {
    host = new URL(url ?? '').hostname;
  } catch {
    // Handled below.
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      'Refusing to add demo orders: DATABASE_URL must point to a database on this machine ' +
        '(localhost or 127.0.0.1), never the shared project.',
    );
  }
}

/** What the checkout asks the customer to confirm: the cart as the cart page shows it. */
export function reviewedCartOf(view: {
  items: readonly { productId: string; quantity: number; lineTotal: number }[];
}) {
  const lines = view.items.map((item) => ({
    productId: item.productId,
    quantity: item.quantity,
    lineTotalCents: Math.round(item.lineTotal * 100),
  }));
  const totals = checkoutTotals(
    lines.map(({ lineTotalCents }) => ({
      lineCents: lineTotalCents,
      listCents: lineTotalCents,
    })),
  );
  return { items: lines, totalCents: Math.round(totals.totalAmount * 100) };
}

export interface DemoDataTools {
  prisma: Pick<
    PrismaService,
    'profile' | 'product' | 'order' | 'orderItem' | 'delivery' | 'review'
  >;
  carts: Pick<CartService, 'addItem'>;
  cartView: Pick<CartViewService, 'view'>;
  checkout: Pick<CheckoutService, 'placeOrder'>;
  deliveries: Pick<DeliveriesService, 'updateStatus'>;
  reviews: Pick<ReviewsService, 'submit' | 'moderate'>;
}

export interface DemoDataResult {
  ordersCreated: number;
  ordersAlreadyThere: boolean;
  soldOut: string;
}

/** The steps a delivery is moved through to end in each status. */
const STEPS: Record<DemoOrder['status'], readonly OrderStatus[]> = {
  processing: [],
  in_transit: [OrderStatus.in_transit],
  delivered: [OrderStatus.in_transit, OrderStatus.delivered],
};

/** Creates what is missing. Needs `seed:demo` and `seed:catalogue` to have run first. */
export async function seedDemoData(
  tools: DemoDataTools,
  customerId: string,
): Promise<DemoDataResult> {
  const { prisma } = tools;
  const result: DemoDataResult = {
    ordersCreated: 0,
    ordersAlreadyThere: false,
    soldOut: SOLD_OUT_MODEL,
  };

  const soldOut = await prisma.product.updateMany({
    where: { model: SOLD_OUT_MODEL },
    data: { stockQuantity: 0 },
  });
  if (soldOut.count === 0) {
    throw new Error(
      `The product ${SOLD_OUT_MODEL} is missing. Run npm run seed:catalogue first.`,
    );
  }

  if ((await prisma.order.count({ where: { userId: customerId } })) > 0) {
    result.ordersAlreadyThere = true;
    return result;
  }

  const manager = await prisma.profile.findUnique({
    where: { email: PRODUCT_MANAGER_EMAIL },
    select: { id: true },
  });
  if (!manager) {
    throw new Error(
      'The demo accounts are missing. Run npm run seed:demo first.',
    );
  }

  const owner = userOwnerKey(customerId);
  for (const demo of DEMO_ORDERS) {
    for (const model of demo.models) {
      const product = await prisma.product.findFirst({
        where: { model, isActive: true },
        select: { id: true },
      });
      if (!product) {
        throw new Error(
          `The product ${model} is missing. Run npm run seed:catalogue first.`,
        );
      }
      await tools.carts.addItem(owner, product.id.toString(), 1);
    }
    const placed = await tools.checkout.placeOrder(
      customerId,
      {
        deliveryRecipient: HISTORY_CUSTOMER.fullName,
        deliveryAddress: HISTORY_CUSTOMER.homeAddress!,
      },
      { cardBrand: 'Visa', cardLast4: '4242' },
      reviewedCartOf(await tools.cartView.view(owner)),
    );
    const orderId = BigInt(placed.orderId);

    for (const delivery of await prisma.delivery.findMany({
      where: { orderId },
      orderBy: { id: 'asc' },
      select: { id: true },
    })) {
      for (const step of STEPS[demo.status]) {
        await tools.deliveries.updateStatus(delivery.id, step);
      }
    }

    const items = await prisma.orderItem.findMany({
      where: { orderId },
      orderBy: { id: 'asc' },
      select: { id: true, productId: true },
    });
    for (const review of demo.reviews ?? []) {
      const item = items[review.line];
      await tools.reviews.submit(
        customerId,
        item.id,
        review.rating,
        review.comment,
      );
      if (review.approved) {
        const saved = await prisma.review.findUnique({
          where: {
            userId_productId: { userId: customerId, productId: item.productId },
          },
          select: { id: true },
        });
        await tools.reviews.moderate(saved!.id, manager.id, 'approved');
      }
    }

    await prisma.order.update({
      where: { id: orderId },
      data: { createdAt: new Date(Date.now() - demo.hoursAgo * 3_600_000) },
    });
    result.ordersCreated++;
  }
  return result;
}
