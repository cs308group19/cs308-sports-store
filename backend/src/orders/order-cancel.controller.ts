import {
  Controller,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import {
  type CancelOrderResponse,
  OrderCancelService,
} from './order-cancel.service.js';

/** SCRUM-44. Only customers cancel, and only their own orders (someone else's order is a 404). */
@Roles(UserRole.customer)
@Controller('me/orders')
export class OrderCancelController {
  constructor(
    @Inject(OrderCancelService) private readonly orders: OrderCancelService,
  ) {}

  /** POST /api/me/orders/12/cancel */
  @Post(':id/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<CancelOrderResponse> {
    return this.orders.cancel(user.id, parseId(id, 'order id'));
  }
}
