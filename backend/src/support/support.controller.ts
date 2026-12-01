import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Ip,
  Param,
  Post,
  Res,
  UseFilters,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, OptionalAuth } from '../auth/decorators.js';
import { parseId } from '../common/id.js';
import {
  CreateConversationDto,
  OpenLinkDto,
  StreamTicketDto,
  SupportMessageDto,
} from './support.dto.js';
import { SupportErrorFilter } from './support.error.filter.js';
import { type SupportCaller, SupportService } from './support.service.js';
import { readTokenHashes, SUPPORT_TOKEN_HEADER } from './support.token.js';

const NO_STORE = 'private, no-store';

function callerOf(
  user: AuthUser | undefined,
  tokens: string | undefined,
  ip: string,
): SupportCaller {
  return { user, tokenHashes: readTokenHashes(tokens), ip };
}

export function conversationIdParam(raw: string): bigint {
  return parseId(raw, 'conversation id');
}

/**
 * SCRUM-47. Live support for customers and guests. A customer is known by their session; a guest
 * proves a request is theirs with the X-Support-Token header.
 */
@OptionalAuth()
@UseFilters(SupportErrorFilter)
@Controller('support')
export class SupportController {
  constructor(
    @Inject(SupportService) private readonly support: SupportService,
  ) {}

  /** 201 for a new request, 200 with the one the caller is already waiting on. */
  @Post('conversations')
  @Header('Cache-Control', NO_STORE)
  async create(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Body() body: CreateConversationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, response } = await this.support.create(
      callerOf(user, tokens, ip),
      body,
    );
    res.status(created ? 201 : 200);
    return response;
  }

  @Get('conversations')
  @Header('Cache-Control', NO_STORE)
  list(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
  ) {
    return this.support.list(callerOf(user, tokens, ip));
  }

  @Get('conversations/:id')
  @Header('Cache-Control', NO_STORE)
  get(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
  ) {
    return this.support.get(
      callerOf(user, tokens, ip),
      conversationIdParam(id),
    );
  }

  @Post('conversations/:id/messages')
  @Header('Cache-Control', NO_STORE)
  addMessage(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() body: SupportMessageDto,
  ) {
    return this.support.addMessage(
      callerOf(user, tokens, ip),
      conversationIdParam(id),
      body.message,
    );
  }

  @Post('conversations/:id/close')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  close(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
  ) {
    return this.support.close(
      callerOf(user, tokens, ip),
      conversationIdParam(id),
    );
  }

  /**
   * SCRUM-116. Opens a request with the signed link from an email, and gives this browser its own
   * guest token for it (null when it can already open the request).
   */
  @Post('conversations/:id/link')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  openLink(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() body: OpenLinkDto,
  ) {
    return this.support.openLink(
      callerOf(user, tokens, ip),
      conversationIdParam(id),
      body.token,
    );
  }

  /** A 60 second ticket for the Server-Sent Events URL, for customers, guests and agents. */
  @Post('stream-ticket')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  streamTicket(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Body() body: StreamTicketDto,
  ) {
    return this.support.streamTicket(
      callerOf(user, tokens, ip),
      body.conversationId == null
        ? null
        : conversationIdParam(body.conversationId),
    );
  }
}
