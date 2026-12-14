import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { CartService } from '../cart/cart.service.js';
import { CartViewService } from '../cart/cart.view.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { DeliveriesService } from '../deliveries/deliveries.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { UsersService } from '../users/users.service.js';
import {
  assertLocalDatabase,
  HISTORY_CUSTOMER,
  SALES_BUYERS,
  seedDemoData,
  seedDemoSales,
} from './demo-data.js';

/**
 * The orders, the sold-out product and the comment waiting for approval that the progress demo
 * shows (SCRUM-118), and the past orders of three more buyers that give the products their
 * popularity (SCRUM-120). Run it after `seed:demo` and `seed:catalogue`. Only for a database on this
 * machine. Safe to run repeatedly.
 *
 *   npm run seed:demo-data
 */
async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to add demo orders when NODE_ENV=production.');
  }
  assertLocalDatabase(process.env.DATABASE_URL);

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const { profile, created } = await app
      .get(UsersService)
      .upsertAccount(HISTORY_CUSTOMER);
    console.log(
      `${created ? 'created' : 'updated'}  customer         ${profile.email}`,
    );
    const tools = {
      prisma: app.get(PrismaService),
      carts: app.get(CartService, { strict: false }),
      cartView: app.get(CartViewService, { strict: false }),
      checkout: app.get(CheckoutService, { strict: false }),
      deliveries: app.get(DeliveriesService, { strict: false }),
      reviews: app.get(ReviewsService, { strict: false }),
    };
    const result = await seedDemoData(tools, profile.id);
    console.log(
      result.ordersAlreadyThere
        ? 'orders: already there'
        : `orders created: ${result.ordersCreated}`,
    );
    console.log(`sold out: ${result.soldOut} (stock 0)`);

    const users = app.get(UsersService);
    const buyerIds: Record<string, string> = {};
    for (const buyer of SALES_BUYERS) {
      const account = await users.upsertAccount(buyer);
      buyerIds[buyer.email] = account.profile.id;
      console.log(
        `${account.created ? 'created' : 'updated'}  customer         ${buyer.email}`,
      );
    }
    const sales = await seedDemoSales(tools, buyerIds);
    console.log(
      sales.ordersCreated === 0
        ? 'sales orders: already there'
        : `sales orders created: ${sales.ordersCreated}`,
    );
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
