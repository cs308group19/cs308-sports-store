import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  UseFilters,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { SupportAgentService } from './support.agent.service.js';
import { conversationIdParam } from './support.controller.js';
import { SupportMessageDto } from './support.dto.js';
import { SupportErrorFilter } from './support.error.filter.js';

const NO_STORE = 'private, no-store';

/** SCRUM-49. Only support agents open these routes; every other role gets 403. */
@Roles(UserRole.support_agent)
@UseFilters(SupportErrorFilter)
@Controller('staff/support')
export class SupportStaffController {
  constructor(
    @Inject(SupportAgentService) private readonly support: SupportAgentService,
  ) {}

  @Get('queue')
  @Header('Cache-Control', NO_STORE)
  queue(@CurrentUser() agent: AuthUser) {
    return this.support.queue(agent);
  }

  @Get('conversations/:id')
  @Header('Cache-Control', NO_STORE)
  get(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.get(agent, conversationIdParam(id));
  }

  /** 409 "Already taken" unless the request is still waiting. */
  @Post('conversations/:id/claim')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  claim(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.claim(agent, conversationIdParam(id));
  }

  @Post('conversations/:id/release')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  release(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.release(agent, conversationIdParam(id));
  }

  @Post('conversations/:id/messages')
  @Header('Cache-Control', NO_STORE)
  addMessage(
    @CurrentUser() agent: AuthUser,
    @Param('id') id: string,
    @Body() body: SupportMessageDto,
  ) {
    return this.support.addMessage(
      agent,
      conversationIdParam(id),
      body.message,
    );
  }

  @Post('conversations/:id/resolve')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  resolve(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.resolve(agent, conversationIdParam(id));
  }
}
