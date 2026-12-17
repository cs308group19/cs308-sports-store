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
  StreamableFile,
  UploadedFiles,
  UseFilters,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, OptionalAuth } from '../auth/decorators.js';
import { parseId } from '../common/id.js';
import {
  AttachmentUrlDto,
  CreateConversationDto,
  OpenLinkDto,
  StreamTicketDto,
  SupportMessageDto,
} from './support.dto.js';
import { SupportErrorFilter } from './support.error.filter.js';
import type { UploadedPart } from './support.files.js';
import { callerOf, conversationIdParam } from './support.request.js';
import { SupportService } from './support.service.js';
import { SUPPORT_TOKEN_HEADER } from './support.token.js';
import { AcceptsFiles, CustomerUploadGuard } from './support.upload.js';

const NO_STORE = 'private, no-store';
export const DOWNLOADS_A_MINUTE = 300;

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

  /** JSON `{ message }`, or multipart with the same and up to three `files` (SCRUM-48). */
  @Post('conversations/:id/messages')
  @Header('Cache-Control', NO_STORE)
  @AcceptsFiles(CustomerUploadGuard)
  addMessage(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() body: SupportMessageDto,
    @UploadedFiles() files?: UploadedPart[],
  ) {
    return this.support.addMessage(
      callerOf(user, tokens, ip),
      conversationIdParam(id),
      body.message,
      files,
    );
  }

  /**
   * SCRUM-48. An attached file, for the owner of its request and for support agents. Anyone else
   * gets the same 404 as for a file that does not exist.
   */
  // A chat loads each of its pictures, so this takes more than the usual 100 a minute.
  @Throttle({ default: { limit: DOWNLOADS_A_MINUTE, ttl: 60_000 } })
  @Get('attachments/:id')
  async download(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.support.download(
      callerOf(user, tokens, ip),
      parseId(id, 'attachment id'),
    );
    // Writes Content-Disposition with the name, whatever characters it has.
    res.attachment(file.fileName);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', NO_STORE);
    // The stored type and nothing guessed from the bytes; no scripts if it is opened.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(file.stream, { length: file.size });
  }

  /**
   * Short-lived signed URL for a private bucket attachment (or `{ url: null }` on local disk).
   * Enforces the same owner/agent authorization and 404 semantics as GET /attachments/:id.
   */
  @Throttle({ default: { limit: DOWNLOADS_A_MINUTE, ttl: 60_000 } })
  @Post('attachments/:id/url')
  @HttpCode(200)
  @Header('Cache-Control', NO_STORE)
  attachmentUrl(
    @CurrentUser() user: AuthUser | undefined,
    @Headers(SUPPORT_TOKEN_HEADER) tokens: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() body: AttachmentUrlDto,
  ) {
    return this.support.signedAttachmentUrl(
      callerOf(user, tokens, ip),
      parseId(id, 'attachment id'),
      body.disposition ?? 'attachment',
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
