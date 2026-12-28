import { userOwnerKey } from '../cart/cart.owner.js';
import type { CartViewService } from '../cart/cart.view.js';
import type { CartService } from '../cart/cart.service.js';
import { PRODUCT_SIZES_SELECT } from '../products/product.select.js';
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
 * SCRUM-165 adds a delivered order to show Casey's expired returns window.
 *
 *   npm run seed:demo && npm run seed:catalogue && npm run seed:demo-data
 *
 * SCRUM-120. A fresh database has popularity 0 almost everywhere, so "sort by popularity" would look
 * random. Three more buyers have past orders that go through the same cart, checkout and delivery
 * steps, so each product's popularity (the units sold) comes only from real purchases.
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
/** The watch shown with exactly one unit left in the demo. */
export const LOW_STOCK_MODEL = 'AD-DIGI-WHT';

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
  {
    status: 'delivered',
    models: ['PM-CAP-WHT'],
    // Like Morgan's old order, returns close based on the purchase date.
    hoursAgo: 40 * 24,
  },
];

/** Buyers whose past orders give the catalogue its popularity order. */
export const SALES_BUYERS: readonly DemoAccount[] = [
  {
    email: 'riley@rally.store',
    password: 'Rally1234',
    fullName: 'Riley Brooks',
    role: UserRole.customer,
    taxId: 'TR-308-61-204',
    homeAddress: '9 Moda Street, Kadıköy, Istanbul 34710',
  },
  {
    email: 'morgan@rally.store',
    password: 'Rally1234',
    fullName: 'Morgan Ellis',
    role: UserRole.customer,
    taxId: 'TR-308-62-315',
    homeAddress: '22 Bagdat Avenue, Maltepe, Istanbul 34844',
  },
  {
    email: 'sam@rally.store',
    password: 'Rally1234',
    fullName: 'Sam Parker',
    role: UserRole.customer,
    taxId: 'TR-308-63-426',
    homeAddress: '5 Cumhuriyet Street, Şişli, Istanbul 34380',
  },
];

export interface DemoSale {
  /** One of the SALES_BUYERS. */
  buyer: string;
  /** One unit of each, so the units sold of a product is the number of orders that list it. */
  models: readonly string[];
  hoursAgo: number;
}

/**
 * Including Casey's purchases, the units sold end as: PM-BTL-RED 7, NK-AF1-WHT 6, AD-3STR-BLK 5,
 * GY-MAT-SET2 4, NK-EGOLI-WHT 3, AD-CAP-BLU 2 and 1 for the rest, including PM-CAP-WHT.
 * These extra buyers' orders are all delivered,
 * four to nineteen days old, except one of Morgan's: forty days, too old to be returned. None is
 * the sold-out product.
 */
export const DEMO_SALES: readonly DemoSale[] = [
  {
    buyer: 'morgan@rally.store',
    models: ['PM-BTL-RED', 'NK-AF1-WHT', 'AD-3STR-BLK', 'GY-MAT-SET2'],
    // 40 days: the store no longer takes this one back.
    hoursAgo: 960,
  },
  {
    buyer: 'sam@rally.store',
    models: ['PM-BTL-RED', 'AD-3STR-BLK', 'NK-EGOLI-WHT'],
    hoursAgo: 456,
  },
  {
    buyer: 'riley@rally.store',
    models: ['PM-BTL-RED', 'NK-AF1-WHT', 'AD-CAP-BLU', 'AD-F50-ORG'],
    hoursAgo: 360,
  },
  {
    buyer: 'morgan@rally.store',
    models: ['NK-AF1-WHT', 'GY-MAT-SET2', 'VN-OSKL-MRN'],
    hoursAgo: 312,
  },
  {
    buyer: 'sam@rally.store',
    models: ['PM-BTL-RED', 'AD-3STR-BLK', 'NK-EGOLI-WHT', 'SP-HLGT-RED'],
    hoursAgo: 264,
  },
  {
    buyer: 'riley@rally.store',
    models: ['PM-BTL-RED', 'NK-AF1-WHT', 'GY-MAT-SET2', 'AS-GELC-WPK'],
    hoursAgo: 216,
  },
  {
    buyer: 'morgan@rally.store',
    models: ['AD-3STR-BLK', 'NK-EGOLI-WHT', 'CV-CTAS-NVY'],
    hoursAgo: 168,
  },
  {
    buyer: 'sam@rally.store',
    models: ['PM-BTL-RED', 'AD-CAP-BLU'],
    hoursAgo: 144,
  },
  {
    buyer: 'riley@rally.store',
    models: ['NK-AF1-WHT', 'AD-3STR-BLK', 'GY-MAT-SET2'],
    hoursAgo: 120,
  },
  {
    buyer: 'morgan@rally.store',
    models: ['PM-BTL-RED', 'NB-MR310-GPR'],
    hoursAgo: 96,
  },
];

/**
 * Moves a demo order into the past. Its payment and its invoice get the same date, so the
 * managers find the invoice on the day the revenue page shows the sale.
 */
function orderDates(hoursAgo: number) {
  const date = new Date(Date.now() - hoursAgo * 3_600_000);
  return {
    createdAt: date,
    invoice: { update: { issuedAt: date } },
    payments: { updateMany: { where: {}, data: { processedAt: date } } },
  };
}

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
  items: readonly {
    productId: string;
    variantId?: string;
    quantity: number;
    lineTotal: number;
  }[];
}) {
  const lines = view.items.map((item) => ({
    productId: item.productId,
    ...(item.variantId ? { variantId: item.variantId } : {}),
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
    | 'profile'
    | 'product'
    | 'order'
    | 'orderItem'
    | 'delivery'
    | 'review'
    | '$transaction'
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

export interface DemoSalesResult {
  ordersCreated: number;
  /** Buyers that already had orders, so nothing was added for them. */
  buyersSkipped: number;
}

/** The steps a delivery is moved through to end in each status. */
const STEPS: Record<DemoOrder['status'], readonly OrderStatus[]> = {
  processing: [],
  in_transit: [OrderStatus.in_transit],
  delivered: [OrderStatus.in_transit, OrderStatus.delivered],
};

async function fillCart(
  tools: DemoDataTools,
  owner: string,
  models: readonly string[],
) {
  for (const model of models) {
    const product = await tools.prisma.product.findFirst({
      where: { model, isActive: true },
      select: { id: true, variants: PRODUCT_SIZES_SELECT },
    });
    if (!product) {
      throw new Error(
        `The product ${model} is missing. Run npm run seed:catalogue first.`,
      );
    }
    const variants = product.variants;
    if (variants?.length) {
      const size = variants.reduce((best, current) =>
        current.stockQuantity > best.stockQuantity ? current : best,
      );
      await tools.carts.addItem(
        owner,
        product.id.toString(),
        1,
        size.id.toString(),
      );
    } else {
      await tools.carts.addItem(owner, product.id.toString(), 1);
    }
  }
}

/** Places the order for what is in the cart, the way the checkout page does. Returns its id. */
async function placeOrder(
  tools: DemoDataTools,
  buyer: DemoAccount,
  buyerId: string,
): Promise<bigint> {
  const placed = await tools.checkout.placeOrder(
    buyerId,
    {
      deliveryRecipient: buyer.fullName,
      deliveryAddress: buyer.homeAddress!,
    },
    { cardBrand: 'Visa', cardLast4: '4242' },
    reviewedCartOf(await tools.cartView.view(userOwnerKey(buyerId))),
    buyer.taxId,
  );
  return BigInt(placed.orderId);
}

async function moveDeliveries(
  tools: DemoDataTools,
  orderId: bigint,
  steps: readonly OrderStatus[],
) {
  for (const delivery of await tools.prisma.delivery.findMany({
    where: { orderId },
    orderBy: { id: 'asc' },
    select: { id: true },
  })) {
    for (const step of steps) {
      await tools.deliveries.updateStatus(delivery.id, step);
    }
  }
}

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

  const soldOut = await prisma.$transaction(async (tx) => {
    const products = await tx.product.updateManyAndReturn({
      where: { model: SOLD_OUT_MODEL },
      data: { stockQuantity: 0 },
      select: { id: true },
    });
    await tx.productVariant.updateMany({
      where: {
        productId: { in: products.map(({ id }) => id) },
        size: { not: null },
      },
      data: { stockQuantity: 0 },
    });
    return products.length;
  });
  if (soldOut === 0) {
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
    await fillCart(tools, owner, demo.models);
    const orderId = await placeOrder(tools, HISTORY_CUSTOMER, customerId);

    await moveDeliveries(tools, orderId, STEPS[demo.status]);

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
      data: orderDates(demo.hoursAgo),
    });
    result.ordersCreated++;
  }
  return result;
}

/**
 * Places the past orders of the extra buyers, so the products have units sold. `buyerIds` maps
 * each buyer's email to their account id. A buyer who already has orders is left alone.
 * The demo's low-stock product is set to one unit after sales.
 */
export async function seedDemoSales(
  tools: DemoDataTools,
  buyerIds: Readonly<Record<string, string>>,
): Promise<DemoSalesResult> {
  const { prisma } = tools;
  const result: DemoSalesResult = { ordersCreated: 0, buyersSkipped: 0 };

  for (const buyer of SALES_BUYERS) {
    const buyerId = buyerIds[buyer.email];
    if (!buyerId) {
      throw new Error(`The account ${buyer.email} is missing.`);
    }
    if ((await prisma.order.count({ where: { userId: buyerId } })) > 0) {
      result.buyersSkipped++;
      continue;
    }
    for (const sale of DEMO_SALES.filter((s) => s.buyer === buyer.email)) {
      await fillCart(tools, userOwnerKey(buyerId), sale.models);
      const orderId = await placeOrder(tools, buyer, buyerId);
      await moveDeliveries(tools, orderId, STEPS.delivered);
      await prisma.order.update({
        where: { id: orderId },
        data: orderDates(sale.hoursAgo),
      });
      result.ordersCreated++;
    }
  }

  const lowStock = await prisma.product.updateMany({
    where: { model: LOW_STOCK_MODEL },
    data: { stockQuantity: 1 },
  });
  if (lowStock.count === 0) {
    throw new Error(
      `The product ${LOW_STOCK_MODEL} is missing. Run npm run seed:catalogue first.`,
    );
  }

  return result;
}
