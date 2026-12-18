import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { BulkDiscountDto, UpdatePricingDto } from './pricing.dto.js';
import { PricingService } from './pricing.service.js';

@Controller('staff/pricing')
@Roles(UserRole.sales_manager)
export class PricingController {
  constructor(
    @Inject(PricingService) private readonly pricing: PricingService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.pricing.list();
  }

  @Post('discount')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  discount(@Body() body: BulkDiscountDto) {
    return this.pricing.applyDiscount(
      body.productIds.map((id) => parseId(id, 'product id')),
      body.discountRate,
    );
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  update(@Param('id') id: string, @Body() body: UpdatePricingDto) {
    return this.pricing.update(parseId(id, 'product id'), {
      price: body.price,
      discountRate: body.discountRate,
    });
  }
}
