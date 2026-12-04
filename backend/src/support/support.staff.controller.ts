import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UploadedFiles,
  UseFilters,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { SupportAgentService } from './support.agent.service.js';
import { SupportCustomerService } from './support.customer.service.js';
import { HistoryQueryDto, SupportMessageDto } from './support.dto.js';
import { SupportErrorFilter } from './support.error.filter.js';
import type { UploadedPart } from './support.files.js';
import { SupportHistoryService } from './support.history.service.js';
import { conversationIdParam } from './support.request.js';
import { AcceptsFiles, AgentUploadGuard } from './support.upload.js';

const NO_STORE = 'private, no-store';

/** SCRUM-49. Only support agents open these routes; every other role gets 403. */
@Roles(UserRole.support_agent)
@UseFilters(SupportErrorFilter)
@Controller('staff/support')
export class SupportStaffController {
  constructor(
    @Inject(SupportAgentService) private readonly support: SupportAgentService,
    @Inject(SupportHistoryService)
    private readonly history: SupportHistoryService,
    @Inject(SupportCustomerService)
    private readonly customers: SupportCustomerService,
  ) {}

  @Get('queue')
  @Header('Cache-Control', NO_STORE)
  queue(@CurrentUser() agent: AuthUser) {
    return this.support.queue(agent);
  }

  /** SCRUM-116. Every request, filtered, 25 a page. */
  @Get('conversations')
  @Header('Cache-Control', NO_STORE)
  list(@Query() query: HistoryQueryDto) {
    return this.history.list(query);
  }

  /** The agents the history can be filtered by. */
  @Get('agents')
  @Header('Cache-Control', NO_STORE)
  agents() {
    return this.history.agents();
  }

  @Get('conversations/:id')
  @Header('Cache-Control', NO_STORE)
  get(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.get(agent, conversationIdParam(id));
  }

  /** SCRUM-50. The account behind a request: 404 for a guest's. */
  @Get('conversations/:id/customer')
  @Header('Cache-Control', NO_STORE)
  customer(@Param('id') id: string) {
    return this.customers.forRequest(conversationIdParam(id));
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

  /** JSON `{ message }`, or multipart with the same and up to three `files` (SCRUM-48). */
  @Post('conversations/:id/messages')
  @Header('Cache-Control', NO_STORE)
  @AcceptsFiles(AgentUploadGuard)
  addMessage(
    @CurrentUser() agent: AuthUser,
    @Param('id') id: string,
    @Body() body: SupportMessageDto,
    @UploadedFiles() files?: UploadedPart[],
  ) {
    return this.support.addMessage(
      agent,
      conversationIdParam(id),
      body.message,
      files,
    );
  }

  @Post('conversations/:id/resolve')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  resolve(@CurrentUser() agent: AuthUser, @Param('id') id: string) {
    return this.support.resolve(agent, conversationIdParam(id));
  }
}
