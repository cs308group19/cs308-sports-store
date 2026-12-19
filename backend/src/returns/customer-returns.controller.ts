import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { ReturnRequestsService } from './return-requests.service.js';
import { CreateReturnDto } from './returns.dto.js';
import type { CustomerReturn } from './returns.types.js';

/** SCRUM-45. Only customers ask for returns, and only for their own orders. */
@Roles(UserRole.customer)
@Controller('me')
export class CustomerReturnsController {
  constructor(
    @Inject(ReturnRequestsService)
    private readonly returns: ReturnRequestsService,
  ) {}

  /** POST /api/me/orders/12/returns with { items: [{ orderItemId: "40", quantity: 1 }], reason } */
  @Post('orders/:id/returns')
  @Header('Cache-Control', 'private, no-store')
  request(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: CreateReturnDto,
  ): Promise<CustomerReturn> {
    return this.returns.requestReturn(user.id, parseId(id, 'order id'), body);
  }

  /** GET /api/me/returns */
  @Get('returns')
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AuthUser): Promise<CustomerReturn[]> {
    return this.returns.listForCustomer(user.id);
  }
}
