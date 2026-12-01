import {
  Controller,
  Inject,
  Param,
  Query,
  Sse,
  UseFilters,
} from '@nestjs/common';
import { Public } from '../auth/decorators.js';
import { conversationIdParam } from './support.controller.js';
import { SupportErrorFilter } from './support.error.filter.js';
import { SupportStreamService } from './support.stream.service.js';

/**
 * SCRUM-47 and SCRUM-49. The Server-Sent Events routes. They are public to the session guard
 * because EventSource cannot send headers: `?ticket=` from POST /api/support/stream-ticket is
 * what opens them.
 */
@Public()
@UseFilters(SupportErrorFilter)
@Controller()
export class SupportStreamController {
  constructor(
    @Inject(SupportStreamService)
    private readonly streams: SupportStreamService,
  ) {}

  @Sse('support/conversations/:id/stream')
  conversation(@Param('id') id: string, @Query('ticket') ticket?: unknown) {
    return this.streams.conversationStream(conversationIdParam(id), ticket);
  }

  @Sse('staff/support/stream')
  agent(@Query('ticket') ticket?: unknown) {
    return this.streams.agentStream(ticket);
  }
}
