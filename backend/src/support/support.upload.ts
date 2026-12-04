import {
  applyDecorators,
  BadRequestException,
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { catchError, type Observable, throwError } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { SupportAgentService } from './support.agent.service.js';
import { MAX_SUPPORT_MESSAGE_LENGTH } from './support.dto.js';
import {
  MAX_FILES,
  MAX_VIDEO_BYTES,
  TOO_LARGE,
  TOO_MANY_FILES,
} from './support.files.js';
import { SupportService } from './support.service.js';
import { callerOf, conversationIdParam } from './support.request.js';
import { SUPPORT_TOKEN_HEADER } from './support.token.js';

export const FILES_FIELD = 'files';

type UploadRequest = Request &
  AuthenticatedRequest & { params: { id: string } };

const hasFiles = (request: Request) => Boolean(request.is('multipart/*'));

/**
 * Refuses an upload before its files are read into memory, when the caller may not write in this
 * request. The service checks everything again when it saves the message.
 */
@Injectable()
export class CustomerUploadGuard implements CanActivate {
  constructor(
    @Inject(SupportService) private readonly support: SupportService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<UploadRequest>();
    if (!hasFiles(request)) return true;
    await this.support.checkUpload(
      callerOf(
        request.user,
        request.get(SUPPORT_TOKEN_HEADER),
        request.ip as string,
      ),
      conversationIdParam(request.params.id),
    );
    return true;
  }
}

/** The same for an agent: only the one who has the request may upload to it. */
@Injectable()
export class AgentUploadGuard implements CanActivate {
  constructor(
    @Inject(SupportAgentService) private readonly support: SupportAgentService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<UploadRequest>();
    if (!hasFiles(request)) return true;
    await this.support.checkUpload(
      request.user!,
      conversationIdParam(request.params.id),
    );
    return true;
  }
}

/** The multipart parser's refusals, in words for the person who is sending. */
export function explainUploadError(error: unknown): unknown {
  const cause = (
    error as { cause?: { name?: string; code?: string; field?: string } }
  )?.cause;
  if (cause?.name !== 'MulterError') return error;
  if (cause.code === 'LIMIT_FILE_SIZE') {
    return new PayloadTooLargeException(`A file is too large. ${TOO_LARGE}`);
  }
  if (
    cause.code === 'LIMIT_FILE_COUNT' ||
    (cause.code === 'LIMIT_UNEXPECTED_FILE' && cause.field === FILES_FIELD)
  ) {
    return new BadRequestException(TOO_MANY_FILES);
  }
  return new BadRequestException(
    `That upload could not be read. Send the text as "message" and the files as "${FILES_FIELD}".`,
  );
}

@Injectable()
export class UploadErrors implements NestInterceptor {
  intercept(
    _context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    return next
      .handle()
      .pipe(catchError((error) => throwError(() => explainUploadError(error))));
  }
}

/**
 * SCRUM-48. A message route that also takes multipart/form-data: the text as "message" and up to
 * three files as "files". A JSON body works as before. Files are held in memory while the request
 * is handled, which these limits keep to 75 MB.
 */
export function AcceptsFiles(guard: new (...args: any[]) => CanActivate) {
  return applyDecorators(
    UseGuards(guard),
    UseInterceptors(
      UploadErrors,
      FilesInterceptor(FILES_FIELD, MAX_FILES, {
        limits: {
          files: MAX_FILES,
          // The largest any file may be; images and PDFs are checked again by type.
          fileSize: MAX_VIDEO_BYTES,
          fields: 1,
          // Four bytes for every character of the longest message.
          fieldSize: MAX_SUPPORT_MESSAGE_LENGTH * 8,
          parts: MAX_FILES + 7,
        },
        // File names arrive as UTF-8, not Latin-1.
        defParamCharset: 'utf8',
      }),
    ),
  );
}
