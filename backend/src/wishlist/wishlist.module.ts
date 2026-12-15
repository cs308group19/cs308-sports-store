import { Module } from '@nestjs/common';
import { DiscountNoticesController } from './discount-notices.controller.js';
import { WishlistController } from './wishlist.controller.js';
import { WishlistService } from './wishlist.service.js';

@Module({
  controllers: [WishlistController, DiscountNoticesController],
  providers: [WishlistService],
})
export class WishlistModule {}
