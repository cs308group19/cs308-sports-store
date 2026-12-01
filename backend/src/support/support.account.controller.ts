import {
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UseFilters,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { SupportErrorFilter } from './support.error.filter.js';
import { SupportLinkingService } from './support.linking.service.js';
import { readTokenHashes, SUPPORT_TOKEN_HEADER } from './support.token.js';

/** SCRUM-116. What belongs to a signed-in customer's account. */
@Roles(UserRole.customer)
@UseFilters(SupportErrorFilter)
@Controller('me/support')
export class SupportAccountController {
  constructor(
    @Inject(SupportLinkingService)
    private readonly linking: SupportLinkingService,
  ) {}

  /** Called right after signing in, next to the cart merge. */
  @Post('link')
  @HttpCode(200)
  link(
    @CurrentUser() customer: AuthUser,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
  ) {
    return this.linking.link(customer, readTokenHashes(tokens));
  }
}
