import { Module } from '@nestjs/common';
import { PricingController } from './pricing.controller.js';
import { PricingService } from './pricing.service.js';
import { WishlistDiscountMailer } from './wishlist-discount.mailer.js';

@Module({
  controllers: [PricingController],
  providers: [PricingService, WishlistDiscountMailer],
})
export class PricingModule {}
