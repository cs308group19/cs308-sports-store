import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { parseId } from '../common/id.js';
import { RefundApprovalService } from './refund-approval.service.js';
import { RejectReturnDto } from './returns.dto.js';
import {
  isReturnStatus,
  type ReturnStatusShown,
  type StaffReturn,
} from './returns.types.js';

/** An empty ?status= means every request; anything but the four statuses is a 400. */
export function parseReturnStatusFilter(
  raw: unknown,
): ReturnStatusShown | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!isReturnStatus(raw)) {
    throw new BadRequestException(
      'status must be requested, received, refunded or rejected.',
    );
  }
  return raw;
}

/**
 * SCRUM-46. Course requirement 16 names only the sales manager for evaluating returns and
 * authorizing refunds, so every other role gets 403 here.
 */
@Roles(UserRole.sales_manager)
@Controller('staff/returns')
export class StaffReturnsController {
  constructor(
    @Inject(RefundApprovalService)
    private readonly refunds: RefundApprovalService,
  ) {}

  /** GET /api/staff/returns?status=received */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Query('status') status?: unknown): Promise<StaffReturn[]> {
    return this.refunds.list(parseReturnStatusFilter(status));
  }

  /** POST /api/staff/returns/5/received */
  @Post(':id/received')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  received(@Param('id') id: string): Promise<StaffReturn> {
    return this.refunds.markReceived(parseId(id, 'return id'));
  }

  /** POST /api/staff/returns/5/approve */
  @Post(':id/approve')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<StaffReturn> {
    return this.refunds.approve(parseId(id, 'return id'), user.id);
  }

  /** POST /api/staff/returns/5/reject with { "reason": "The box was opened." } */
  @Post(':id/reject')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: RejectReturnDto,
  ): Promise<StaffReturn> {
    return this.refunds.reject(parseId(id, 'return id'), user.id, body.reason);
  }
}
